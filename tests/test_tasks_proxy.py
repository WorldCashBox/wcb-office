import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "apps" / "api"))

import httpx
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.database import get_db
from app.dependencies import get_current_user
from app.routers import tasks_proxy


def _app() -> FastAPI:
    app = FastAPI()
    app.include_router(tasks_proxy.router, prefix="/api/tasks")
    app.dependency_overrides[get_db] = lambda: AsyncMock()
    return app


class TasksProxyTests(unittest.TestCase):
    def test_missing_session_is_unauthorized_not_missing_route(self):
        with TestClient(_app()) as client:
            response = client.get("/api/tasks/boards/current")
        self.assertEqual(response.status_code, 401)
        self.assertNotEqual(response.json().get("detail"), "Not Found")

    def test_board_request_reaches_tasks_with_workspace_context(self):
        app = _app()
        app.dependency_overrides[get_current_user] = lambda: SimpleNamespace(
            id="u1", org_id="worldcashfit", role="admin", modules=["board"]
        )
        seen: dict[str, str] = {}

        def handler(request: httpx.Request) -> httpx.Response:
            seen["url"] = str(request.url)
            seen["auth"] = request.headers.get("authorization", "")
            seen["workspace"] = request.headers.get("x-workspace-context", "")
            seen["cookie"] = request.headers.get("cookie", "")
            return httpx.Response(200, json={"id": "board-fit", "columns": []})

        transport = httpx.MockTransport(handler)
        original = httpx.AsyncClient

        def client_factory(**kwargs):
            kwargs["transport"] = transport
            return original(**kwargs)

        with patch.object(tasks_proxy, "tasks_workspace_token", AsyncMock(return_value=("workspace-token", "administrator"))), patch.object(
            tasks_proxy, "caller_access_token", return_value=("caller-token", {"exp": 2_000_000_000, "sid": "s1"})
        ), patch.object(tasks_proxy, "create_access_token", return_value="tasks-access"), patch.object(
            tasks_proxy.httpx, "AsyncClient", side_effect=client_factory
        ):
            with TestClient(app) as client:
                response = client.get(
                    "/api/tasks/boards/current",
                    headers={"x-tasks-department": "all", "cookie": "wcb_access=caller-token"},
                )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["id"], "board-fit")
        self.assertTrue(seen["url"].endswith("/api/boards/current"))
        self.assertEqual(seen["auth"], "Bearer tasks-access")
        self.assertEqual(seen["workspace"], "workspace-token")
        self.assertEqual(seen["cookie"], "wcb_access=caller-token")
