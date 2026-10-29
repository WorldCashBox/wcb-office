"""Private report enforces live membership, tenant and revocable module grants."""
import asyncio
import sys
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "apps" / "api"))

from fastapi import FastAPI
from fastapi.testclient import TestClient
from app.dependencies import get_current_user
from app.database import get_db
from app.routers.sbis_msa import router
from app.config import settings
from app.services import sbis_msa
from app.services.entitlements.materialize import modules_for_membership
from app.tenant_gates import modules_for_org


def test_report_live_access_and_revocation(tmp_path):
    report = tmp_path / "index.html"
    report.write_text('<!doctype html><title>Private report</title><nav id="nav"></nav>', encoding="utf-8")
    app = FastAPI()
    app.include_router(router)
    client = TestClient(app)
    db = AsyncMock()
    app.dependency_overrides[get_db] = lambda: db
    org = SimpleNamespace(id="org", slug="msa-auto")
    member = SimpleNamespace(id="member", role="manager")
    membership_result = Mock()
    membership_result.one_or_none.return_value = (org, member)
    grants_result = Mock()
    grants_result.scalars.return_value.all.return_value = ["sbis-msa"]
    db.execute.side_effect = lambda *a, **kw: membership_result if len(db.execute.call_args_list) % 2 else grants_result
    with patch.object(settings, "sbis_msa_report_path", str(report)), patch.object(
        sbis_msa, "entitled_module_keys", AsyncMock(return_value={"sbis-msa"})
    ):
        assert client.get("/sbis-msa/report").status_code == 401
        app.dependency_overrides[get_current_user] = lambda: SimpleNamespace(id="u", org_id="msa-auto", modules=["sbis-msa"])
        response = client.get("/sbis-msa/report")
        assert response.status_code == 200
        assert "no-store" in response.headers["cache-control"]
        assert 'href="/" target="_top"' in response.text
        assert 'target="_blank"' not in response.text
        # Same session, last grant removed: stale modules must not restore access.
        grants_result.scalars.return_value.all.return_value = []
        assert client.get("/sbis-msa/report").status_code == 403
        # An org admin gets the org's entitled report without an individual grant.
        db.execute.side_effect = None
        db.execute.return_value = membership_result
        member.role = "admin"
        assert client.get("/sbis-msa/report").status_code == 200
        # Missing entitlement blocks even admin.
        with patch.object(sbis_msa, "entitled_module_keys", AsyncMock(return_value=set())):
            assert client.get("/sbis-msa/report").status_code == 403
        for slug in ("wcb", "other", ""):
            app.dependency_overrides[get_current_user] = lambda: SimpleNamespace(id="u", org_id=slug, modules=["sbis-msa"], role="admin")
            assert client.get("/sbis-msa/report").status_code == 403
        app.dependency_overrides[get_current_user] = lambda: SimpleNamespace(id="u", org_id="msa-auto")
        membership_result.one_or_none.return_value = None
        assert client.get("/sbis-msa/report").status_code == 403
        membership_result.one_or_none.return_value = (org, member)
        report.write_text("<html>Changed report structure</html>", encoding="utf-8")
        assert client.get("/sbis-msa/report").status_code == 503
        report.unlink()
        assert client.get("/sbis-msa/report").status_code == 503


def test_no_legacy_fallback_for_private_report():
    db = AsyncMock()
    result = Mock()
    result.scalars.return_value.all.return_value = []
    db.execute.return_value = result
    modules = asyncio.run(modules_for_membership(
        db, entitled={"sbis-msa"}, slug="msa-auto",
        membership=SimpleNamespace(id="m", role="viewer"), prev_modules=["sbis-msa"],
    ))
    assert modules == []


def test_tenant_gate():
    for slug in ("wcb", "other", None):
        assert modules_for_org(["sbis-msa"], org_id=slug) == []
    assert modules_for_org(["sbis-msa"], org_id="msa-auto") == ["sbis-msa"]
