from __future__ import annotations

import math
from typing import Any
from urllib.parse import urlparse

import httpx

from app.desk.config import get_settings


_XAI_EFFORTS = {"low", "medium", "high", "xhigh"}


def _is_xai(base_url: str) -> bool:
    return "x.ai" in (base_url or "").lower()


def proxy_url(value: Any) -> str:
    """Accept http(s) or socks5 proxy URLs. Empty means a direct connection."""
    text = str(value or "").strip()
    if not text:
        return ""
    parsed = urlparse(text)
    if parsed.scheme not in {"http", "https", "socks5", "socks5h"} or not parsed.hostname:
        raise ValueError("Прокси должен быть вида http://хост:порт")
    return text


def chosen_proxy(org_llm: dict | None, env_proxy: str) -> str:
    """A proxy saved in settings wins. An empty field keeps the server line."""
    org_llm = org_llm or {}
    raw = org_llm.get("http_proxy") if str(org_llm.get("http_proxy") or "").strip() else env_proxy
    try:
        return proxy_url(raw)
    except ValueError:
        return ""


def _clean_secret(value: Any) -> str:
    """Drop spaces, line breaks and a copied Bearer prefix. The xAI dialog wraps a key onto two lines."""
    text = "".join(str(value or "").split()).strip("'\"")
    if text.lower().startswith("bearer"):
        text = text[6:].lstrip()
    return "".join(ch for ch in text if ch.isascii() and not ch.isspace())


def _reasoning_effort_for(base_url: str, effort: str | None) -> str | None:
    """grok-4.5+ rejects effort \"none\" with HTTP 400 and defaults to high when the field is omitted."""
    if not effort:
        return None
    value = effort.strip().lower()
    if not _is_xai(base_url):
        return value
    if value in _XAI_EFFORTS:
        return value
    return "low"


def _to_responses_tools(tools: list[dict[str, Any]] | None) -> list[dict[str, Any]] | None:
    if not tools:
        return None
    out: list[dict[str, Any]] = []
    for t in tools:
        if t.get("type") == "function" and "function" in t:
            fn = t["function"]
            out.append(
                {
                    "type": "function",
                    "name": fn["name"],
                    "description": fn.get("description") or "",
                    "parameters": fn.get("parameters") or {"type": "object", "properties": {}},
                }
            )
        else:
            out.append(t)
    return out


def _to_responses_content(content: Any) -> Any:
    """Normalize chat-style multimodal content to Responses API parts."""
    if not isinstance(content, list):
        return content or ""
    out: list[dict[str, Any]] = []
    for part in content:
        if not isinstance(part, dict):
            continue
        ptype = part.get("type")
        if ptype in ("input_text", "text"):
            out.append({"type": "input_text", "text": part.get("text") or part.get("content") or ""})
        elif ptype in ("input_image", "image_url"):
            url = part.get("image_url")
            if isinstance(url, dict):
                url = url.get("url") or ""
            item: dict[str, Any] = {"type": "input_image", "image_url": url or ""}
            if part.get("detail"):
                item["detail"] = part["detail"]
            out.append(item)
        else:
            out.append(part)
    return out


def _to_chat_completions_content(content: Any) -> Any:
    if not isinstance(content, list):
        return content or ""
    out: list[dict[str, Any]] = []
    for part in content:
        if not isinstance(part, dict):
            continue
        ptype = part.get("type")
        if ptype in ("input_text", "text"):
            out.append({"type": "text", "text": part.get("text") or ""})
        elif ptype in ("input_image", "image_url"):
            url = part.get("image_url")
            if isinstance(url, dict):
                url = url.get("url") or ""
            out.append({"type": "image_url", "image_url": {"url": url or ""}})
        else:
            out.append(part)
    return out


def _split_messages(messages: list[dict[str, Any]]) -> tuple[str | None, list[dict[str, Any]]]:
    instructions = None
    input_items: list[dict[str, Any]] = []
    for m in messages:
        role = m.get("role")
        if role == "system" and instructions is None:
            instructions = m.get("content") or ""
            continue
        if role == "tool":
            input_items.append(
                {
                    "type": "function_call_output",
                    "call_id": m.get("tool_call_id") or m.get("id") or "",
                    "output": m.get("content") or "",
                }
            )
            continue
        if role == "assistant" and m.get("tool_calls"):
            # skip — Responses uses previous_response_id + function_call_output
            if m.get("content"):
                input_items.append({"role": "assistant", "content": m["content"]})
            continue
        content = _to_responses_content(m.get("content"))
        input_items.append({"role": role or "user", "content": content})
    return instructions, input_items


def _messages_have_images(messages: list[dict[str, Any]]) -> bool:
    for m in messages:
        c = m.get("content")
        if isinstance(c, list):
            for part in c:
                if isinstance(part, dict) and part.get("type") in ("input_image", "image_url"):
                    return True
    return False


def _parse_responses_output(data: dict[str, Any]) -> dict[str, Any]:
    if not isinstance(data, dict):
        data = {}
    content_parts: list[str] = []
    tool_calls: list[dict[str, Any]] = []
    if data.get("output_text"):
        content_parts.append(str(data["output_text"]))
    for item in data.get("output") or []:
        if isinstance(item, str):
            content_parts.append(item)
            continue
        if not isinstance(item, dict):
            continue
        itype = item.get("type")
        if itype == "message":
            content = item.get("content")
            if isinstance(content, str):
                content_parts.append(content)
            elif isinstance(content, list):
                for block in content:
                    if isinstance(block, str):
                        content_parts.append(block)
                        continue
                    if not isinstance(block, dict):
                        continue
                    btype = block.get("type")
                    if btype in ("output_text", "text"):
                        content_parts.append(block.get("text") or "")
                    elif isinstance(block.get("text"), str):
                        content_parts.append(block["text"])
            elif item.get("text"):
                content_parts.append(str(item["text"]))
        elif itype == "function_call":
            tool_calls.append(
                {
                    "id": item.get("call_id") or item.get("id") or "",
                    "type": "function",
                    "function": {
                        "name": item.get("name") or "",
                        "arguments": item.get("arguments") or "{}",
                    },
                }
            )
        elif itype == "reasoning" and item.get("summary"):
            # ignore reasoning text for client reply
            pass
    usage = data.get("usage") if isinstance(data.get("usage"), dict) else {}
    return {
        "content": "\n".join(p for p in content_parts if p).strip(),
        "tool_calls": tool_calls,
        "prompt_tokens": usage.get("input_tokens") or usage.get("prompt_tokens") or 0,
        "completion_tokens": usage.get("output_tokens") or usage.get("completion_tokens") or 0,
        "model": data.get("model") or "",
        "response_id": data.get("id"),
        "api": "responses",
        "raw": data,
    }


class LLMProvider:
    """
    OpenAI-compatible chat/completions + xAI Responses API.

    For api.x.ai defaults to /v1/responses (grok-4.7).
    Other providers use /chat/completions.
    """

    def __init__(self, overrides: dict[str, Any] | None = None) -> None:
        self.settings = get_settings()
        o = overrides or {}
        self.base_url = (o.get("base_url") or self.settings.llm_base_url).rstrip("/")
        self._env_key = _clean_secret(self.settings.effective_llm_api_key)
        org_key = _clean_secret(o.get("api_key"))
        self._org_key = "" if org_key == "***" else org_key
        # Ключ из настроек на сайте важнее обрезанного ключа в файле на сервере.
        self.api_key = self._org_key or self._env_key
        self.key_source = "настроек" if self._org_key else "сервера"
        self.model = o.get("model") or self.settings.llm_model
        self.embedding_model = o.get("embedding_model") or self.settings.llm_embedding_model
        style = (o.get("api_style") or "").strip().lower()
        if style in ("responses", "chat_completions"):
            self.api_style = style
        else:
            self.api_style = "responses" if _is_xai(self.base_url) else "chat_completions"
        self.http_proxy = chosen_proxy(o, self.settings.llm_http_proxy)

    @property
    def enabled(self) -> bool:
        return bool(self.api_key)

    async def chat(
        self,
        messages: list[dict[str, Any]],
        *,
        model: str | None = None,
        tools: list[dict[str, Any]] | None = None,
        temperature: float = 0.3,
        max_tokens: int = 500,
        previous_response_id: str | None = None,
        reasoning_effort: str | None = None,
        request_timeout: float | None = None,
    ) -> dict[str, Any]:
        if not self.enabled:
            return self._offline_reply(messages)

        try:
            return await self._dispatch(
                messages,
                model=model,
                tools=tools,
                temperature=temperature,
                max_tokens=max_tokens,
                previous_response_id=previous_response_id,
                reasoning_effort=reasoning_effort,
                request_timeout=request_timeout,
            )
        except httpx.HTTPStatusError as exc:
            if exc.response.status_code in (401, 403) and self._swap_key():
                return await self._dispatch(
                    messages,
                    model=model,
                    tools=tools,
                    temperature=temperature,
                    max_tokens=max_tokens,
                    previous_response_id=previous_response_id,
                    reasoning_effort=reasoning_effort,
                    request_timeout=request_timeout,
                )
            raise

    def _swap_key(self) -> bool:
        other = self._org_key if self.api_key == self._env_key else self._env_key
        if not other or other == self.api_key:
            return False
        self.api_key = other
        self.key_source = "настроек" if other == self._org_key else "сервера"
        return True

    async def _dispatch(
        self,
        messages: list[dict[str, Any]],
        *,
        model: str | None,
        tools: list[dict[str, Any]] | None,
        temperature: float,
        max_tokens: int,
        previous_response_id: str | None,
        reasoning_effort: str | None,
        request_timeout: float | None,
    ) -> dict[str, Any]:
        effort = _reasoning_effort_for(self.base_url, reasoning_effort)
        if self.api_style == "responses":
            return await self._chat_responses(
                messages,
                model=model,
                tools=tools,
                temperature=temperature,
                max_tokens=max_tokens,
                previous_response_id=previous_response_id,
                reasoning_effort=effort,
                request_timeout=request_timeout,
            )
        return await self._chat_completions(
            messages,
            model=model,
            tools=tools,
            temperature=temperature,
            max_tokens=max_tokens,
            request_timeout=request_timeout,
        )

    async def _chat_responses(
        self,
        messages: list[dict[str, Any]],
        *,
        model: str | None,
        tools: list[dict[str, Any]] | None,
        temperature: float,
        max_tokens: int,
        previous_response_id: str | None,
        reasoning_effort: str | None = None,
        request_timeout: float | None = None,
    ) -> dict[str, Any]:
        instructions, input_items = _split_messages(messages)
        payload: dict[str, Any] = {
            "model": model or self.model,
            "input": input_items,
            "temperature": temperature,
            "max_output_tokens": max_tokens,
        }
        if reasoning_effort:
            payload["reasoning"] = {"effort": reasoning_effort}
        if instructions:
            payload["instructions"] = instructions
        converted = _to_responses_tools(tools)
        if converted:
            payload["tools"] = converted
        if previous_response_id:
            payload["previous_response_id"] = previous_response_id
            # when continuing with tool outputs only, input may be just function_call_output items
            only_tool_out = all(i.get("type") == "function_call_output" for i in input_items)
            if only_tool_out:
                payload["input"] = input_items
        # xAI: image turns should not store server history
        if _messages_have_images(messages):
            payload["store"] = False

        headers = {
            "Authorization": f"Bearer {self.api_key}",
            "Content-Type": "application/json",
        }
        timeout = request_timeout or 90.0

        async def _post(client: httpx.AsyncClient, body: dict[str, Any]) -> httpx.Response:
            return await client.post("/responses", json=body, headers=headers)

        async with self._http_client(timeout) as client:
            tried_alt = False
            try:
                resp = await _post(client, payload)
            except httpx.TimeoutException:
                tried_alt = True
                if payload.get("reasoning", {}).get("effort") not in (None, "low"):
                    payload["reasoning"] = {"effort": "low"}
                resp = await _post(client, payload)
            if resp.status_code >= 400 and payload.get("reasoning", {}).get("effort") not in (None, "low") and not tried_alt:
                payload["reasoning"] = {"effort": "low"}
                resp = await _post(client, payload)
            if resp.status_code >= 400:
                # fallback to legacy chat completions if responses rejects
                try:
                    return await self._chat_completions(
                        messages,
                        model=model,
                        tools=tools,
                        temperature=temperature,
                        max_tokens=max_tokens,
                        request_timeout=timeout,
                        reasoning_effort=reasoning_effort,
                    )
                except Exception:
                    resp.raise_for_status()
            data = resp.json()
        return _parse_responses_output(data)

    async def _chat_completions(
        self,
        messages: list[dict[str, Any]],
        *,
        model: str | None,
        tools: list[dict[str, Any]] | None,
        temperature: float,
        max_tokens: int = 500,
        request_timeout: float | None = None,
        reasoning_effort: str | None = None,
    ) -> dict[str, Any]:
        normalized_messages: list[dict[str, Any]] = []
        for m in messages:
            item = {k: v for k, v in m.items() if k in ("role", "content", "tool_calls", "tool_call_id", "name")}
            if "content" in item:
                item["content"] = _to_chat_completions_content(item.get("content"))
            normalized_messages.append(item)
        payload: dict[str, Any] = {
            "model": model or self.model,
            "messages": normalized_messages,
            "temperature": temperature,
            "max_tokens": max_tokens,
        }
        if reasoning_effort:
            payload["reasoning_effort"] = reasoning_effort
        if tools:
            payload["tools"] = tools
            payload["tool_choice"] = "auto"

        headers = {
            "Authorization": f"Bearer {self.api_key}",
            "Content-Type": "application/json",
        }
        async with self._http_client(request_timeout or 120.0) as client:
            resp = await client.post("/chat/completions", json=payload, headers=headers)
            resp.raise_for_status()
            data = resp.json()
        choice = data["choices"][0]["message"]
        usage = data.get("usage") or {}
        return {
            "content": choice.get("content") or "",
            "tool_calls": choice.get("tool_calls") or [],
            "prompt_tokens": usage.get("prompt_tokens", 0),
            "completion_tokens": usage.get("completion_tokens", 0),
            "model": data.get("model") or payload["model"],
            "response_id": None,
            "api": "chat_completions",
            "raw": data,
        }

    async def embed(self, texts: list[str]) -> list[list[float]]:
        if not self.enabled or not texts:
            return [self._hash_embed(t) for t in texts]
        # xAI may not expose OpenAI embeddings — fall back to local hash
        if _is_xai(self.base_url):
            return [self._hash_embed(t) for t in texts]
        headers = {
            "Authorization": f"Bearer {self.api_key}",
            "Content-Type": "application/json",
        }
        payload = {"model": self.embedding_model, "input": texts}
        async with self._http_client(60.0) as client:
            resp = await client.post("/embeddings", json=payload, headers=headers)
            resp.raise_for_status()
            data = resp.json()
        return [row["embedding"] for row in data["data"]]

    def _http_client(self, timeout: float) -> httpx.AsyncClient:
        kwargs: dict[str, Any] = {"base_url": self.base_url, "timeout": timeout, "trust_env": False}
        if self.http_proxy:
            kwargs["proxy"] = self.http_proxy
        return httpx.AsyncClient(**kwargs)

    def _offline_reply(self, messages: list[dict[str, Any]]) -> dict[str, Any]:
        last_user = next((m["content"] for m in reversed(messages) if m.get("role") == "user"), "")
        text = (
            "Здравствуйте! Я Александр, менеджер WorldCashbox. "
            "Подскажу по онлайн-кассам, Эвотор/АТОЛ, ОФД и маркировке. "
            f"Вы написали: «{last_user[:200]}». "
            "Уточните, пожалуйста: сфера бизнеса, сколько касс нужно и город?"
        )
        return {
            "content": text,
            "tool_calls": [],
            "prompt_tokens": 0,
            "completion_tokens": 0,
            "model": "offline-stub",
            "response_id": None,
            "api": "offline",
            "raw": {},
        }

    def _hash_embed(self, text: str, dim: int = 64) -> list[float]:
        vec = [0.0] * dim
        for i, ch in enumerate(text.lower()):
            vec[i % dim] += (ord(ch) % 97) / 97.0
        norm = math.sqrt(sum(v * v for v in vec)) or 1.0
        return [v / norm for v in vec]


def cosine(a: list[float], b: list[float]) -> float:
    if not a or not b or len(a) != len(b):
        return 0.0
    return sum(x * y for x, y in zip(a, b)) / (
        (math.sqrt(sum(x * x for x in a)) or 1.0) * (math.sqrt(sum(y * y for y in b)) or 1.0)
    )


def llm_status_payload(org_settings: dict | None = None) -> dict[str, Any]:
    settings = get_settings()
    org_llm = (org_settings or {}).get("llm") or {}
    env_key = _clean_secret(settings.effective_llm_api_key)
    org_key = _clean_secret(org_llm.get("api_key"))
    if org_key == "***":
        org_key = ""
    key = org_key or env_key
    base = org_llm.get("base_url") or settings.llm_base_url
    model = org_llm.get("model") or settings.llm_model
    style = org_llm.get("api_style") or ("responses" if _is_xai(base) else "chat_completions")
    source = "org" if org_key else "env"
    proxy = chosen_proxy(org_llm, settings.llm_http_proxy)
    return {
        "enabled": bool(key),
        "mode": "live" if key else "offline-stub",
        "source": source,
        "base_url": base,
        "model": model,
        "api_style": style,
        "api_key_set": bool(key),
        "api_key_length": len(key),
        "saved_key_length": len(org_key),
        "proxy_set": bool(proxy),
    }
