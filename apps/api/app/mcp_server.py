"""Streamable HTTP entry point shared by the Office modules."""

from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from urllib.parse import urlsplit

from fastapi import HTTPException, Request
from mcp.server import Server, ServerRequestContext
from mcp.server.transport_security import TransportSecuritySettings
from mcp.types import (
    CallToolRequestParams,
    CallToolResult,
    ListToolsResult,
    PaginatedRequestParams,
    TextContent,
    Tool,
    ToolAnnotations,
)
from pydantic import BaseModel, ValidationError
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.datastructures import MutableHeaders
from starlette.responses import JSONResponse
from starlette.types import Message, Receive, Scope, Send

from app.config import settings
from app.database import SessionLocal
from app.services import audit, mcp_access, mcp_tools
from app.services.mcp_access import McpIdentity, McpScope

MCP_PATH = "/api/v1/mcp"


@dataclass(frozen=True)
class ToolDefinition:
    tool: Tool
    scopes: frozenset[McpScope]
    arguments: type[BaseModel]
    handler: Callable[..., Awaitable[BaseModel]]


def _read_tool(
    name: str,
    description: str,
    scopes: frozenset[McpScope],
    arguments: type[BaseModel],
    result: type[BaseModel],
    handler: Callable[..., Awaitable[BaseModel]],
) -> ToolDefinition:
    return ToolDefinition(
        tool=Tool(
            name=name,
            description=description,
            input_schema=arguments.model_json_schema(),
            output_schema=result.model_json_schema(),
            annotations=ToolAnnotations(read_only_hint=True, open_world_hint=False),
        ),
        scopes=scopes,
        arguments=arguments,
        handler=handler,
    )


TOOLS = {
    definition.tool.name: definition
    for definition in (
        _read_tool(
            "clients_search",
            "Найти доступных клиентов Office по названию или ИНН. Возвращает id, название, ИНН и ссылку. "
            "Для следующей страницы передайте next_offset как offset.",
            frozenset({"clients:read"}),
            mcp_tools.SearchClientsArgs,
            mcp_tools.ClientSearchResult,
            mcp_tools.search_clients,
        ),
        _read_tool(
            "tasks_list_for_client",
            "Найти открытые задачи клиента в доступных отделах. Передайте id из clients_search. "
            "Возвращает стадию, срок и ссылку на задачу. Для следующей страницы передайте next_offset как offset.",
            frozenset({"clients:read", "board:read"}),
            mcp_tools.ClientTasksArgs,
            mcp_tools.ClientTasksResult,
            mcp_tools.list_client_tasks,
        ),
    )
}


@dataclass(frozen=True)
class McpRequest:
    db: AsyncSession
    identity: McpIdentity


async def _allowed(db: AsyncSession, identity: McpIdentity) -> set[McpScope]:
    return (await mcp_access.available_scopes(db, identity.user)).intersection(identity.credential.scopes)


async def _list_tools(ctx: ServerRequestContext, _params: PaginatedRequestParams | None) -> ListToolsResult:
    request: McpRequest = ctx.request.state.office_mcp
    allowed = await _allowed(request.db, request.identity)
    return ListToolsResult(
        tools=[tool.tool for tool in TOOLS.values() if tool.scopes <= allowed],
        ttl_ms=0,
        cache_scope="private",
    )


def _tool_error(message: str) -> CallToolResult:
    return CallToolResult(content=[TextContent(type="text", text=message)], is_error=True)


async def _call_tool(ctx: ServerRequestContext, params: CallToolRequestParams) -> CallToolResult:
    request: McpRequest = ctx.request.state.office_mcp
    db, identity = request.db, request.identity
    tool = TOOLS.get(params.name)
    outcome = "ok"
    if tool is None or not tool.scopes <= await _allowed(db, identity):
        outcome = "denied"
        result = _tool_error("Инструмент недоступен")
    else:
        try:
            arguments = tool.arguments.model_validate(params.arguments or {})
        except ValidationError:
            outcome = "invalid_arguments"
            result = _tool_error("Проверьте аргументы по схеме инструмента")
        else:
            try:
                data = await tool.handler(db, identity.user, arguments)
            except HTTPException as exc:
                outcome = f"http_{exc.status_code}"
                result = _tool_error(exc.detail)
            else:
                result = CallToolResult(
                    content=[TextContent(type="text", text=data.model_dump_json())],
                    structured_content=data.model_dump(mode="json"),
                )
    await audit.record(
        db, actor=identity.user, action="mcp.tool_called", entity_type="mcp_credential",
        entity_id=identity.credential.id, meta={"tool": tool.tool.name if tool else None, "outcome": outcome},
        request=ctx.request,
    )
    await db.commit()
    return result


def _input_schema(name: str) -> dict | None:
    tool = TOOLS.get(name)
    return tool.tool.input_schema if tool else None


class McpTransport:
    def __init__(self, sessions=SessionLocal):
        self.sessions = sessions
        self.server = Server(
            "WCB Office", version="0.1.0",
            on_list_tools=_list_tools, on_call_tool=_call_tool, get_tool_input_schema=_input_schema,
        )
        hosts = [urlsplit(settings.issuer).netloc]
        origins = [settings.issuer]
        if not settings.is_production:
            hosts.extend(["localhost:*", "127.0.0.1:*", "[::1]:*"])
            origins.extend(["http://localhost:*", "http://127.0.0.1:*", "http://[::1]:*"])
        self.app = self.server.streamable_http_app(
            streamable_http_path=MCP_PATH,
            json_response=True,
            stateless_http=True,
            max_request_body_size=64 * 1024,
            transport_security=TransportSecuritySettings(allowed_hosts=hosts, allowed_origins=origins),
        )

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        request = Request(scope)

        async def send_private(message: Message) -> None:
            if message["type"] == "http.response.start":
                MutableHeaders(scope=message)["Cache-Control"] = "no-store"
            await send(message)

        async with self.sessions() as db:
            try:
                identity = await mcp_access.authenticate(db, request.headers.get("authorization", ""))
            except HTTPException as exc:
                response = JSONResponse({"detail": exc.detail}, status_code=exc.status_code, headers=exc.headers)
                await response(scope, receive, send_private)
                return
            request.state.office_mcp = McpRequest(db, identity)
            await self.app(scope, receive, send_private)
