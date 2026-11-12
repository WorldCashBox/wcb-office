"""Local dev API for the Clients UI: SQLite in memory + demo data, no Postgres or login.

    python scripts/clients_dev_server.py [port]      # default 8010

Pick the acting user with the cookie `dev_user` (anna = manager, lena = leader,
eugene, igor = engineer) and set cookie `wcb_access=dev` so the Next middleware lets you in.
Not for production: it replaces authentication entirely.
"""

from __future__ import annotations

import asyncio
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "apps" / "api"))

import uvicorn  # noqa: E402
from fastapi import Depends, Request  # noqa: E402

from app.dependencies import get_current_user  # noqa: E402
from app.user_out import user_out  # noqa: E402
from tests.support.clients_world import World  # noqa: E402

CLIENTS = ["clients", "board"]

DEMO = [
    ("ООО «Вектор Ритейл»", "legal", "7707083893", "active", "anna", [("Мария Соколова", "Директор", "+7 (999) 123-45-67", True)]),
    ("ИП Кузнецов Андрей Петрович", "ip", "590312345678", "active", "anna", [("Андрей Кузнецов", "Владелец", "+7 (342) 200-11-22", True)]),
    ("ООО «Пермь Продукт»", "legal", "5902123456", "lead", "boris", [("Ольга Ветрова", "Бухгалтер", "+7 (912) 555-01-02", True)]),
    ("ООО «Каскад»", "legal", "5904987654", "paused", "boris", []),
    ("ИП Мазитов Рустам", "ip", "590400112233", "lost", "anna", []),
]


async def seed(w: World) -> None:
    await w.add_user("anna", workspace="manager", modules=CLIENTS)
    await w.add_user("boris", workspace="manager", modules=CLIENTS)
    await w.add_user("lena", workspace="leader", modules=CLIENTS, role="admin")
    await w.add_user("eugene", workspace="engineer", modules=["board"], role="viewer")
    await w.add_user("igor", workspace="engineer", modules=["board"], role="viewer")
    await w.call("lena", "POST", "/clients/fields", json={
        "key": "segment", "label": "Сегмент", "type": "select", "options": ["Малый бизнес", "Средний бизнес"],
        "section": "Коммерция"})
    await w.call("lena", "POST", "/clients/fields", json={
        "key": "gate", "label": "Как пройти", "type": "text", "section": "Адрес", "engineer_visible": True})
    for i, (name, kind, inn, status, owner, contacts) in enumerate(DEMO):
        r = await w.call(owner, "POST", "/clients", json={
            "name": name, "kind": kind, "inn": inn, "status": status,
            "custom": {"segment": "Малый бизнес"} if i % 2 == 0 else {}})
        cid = r.json()["id"]
        for cname, pos, phone, primary in contacts:
            await w.call(owner, "POST", f"/clients/{cid}/contacts", json={
                "name": cname, "position": pos, "is_primary": primary, "channels": [{"kind": "phone", "value": phone}]})
        if i == 0:
            await w.call(owner, "POST", f"/clients/{cid}/deals", json={"title": "Эвотор 7.3 и ОФД на 15 месяцев", "kind": "new_product", "amount": 38500})
            await w.call(owner, "POST", f"/clients/{cid}/deals", json={"title": "Продление СБИС", "kind": "renewal", "amount": 6400, "status": "won"})
            await w.call(owner, "POST", f"/clients/{cid}/equipment", json={"name": "Касса Эвотор 7.3", "serial_number": "00380100123456"})
            await w.call(owner, "POST", f"/clients/{cid}/interactions", json={"kind": "call", "body": "Звонили по продлению ОФД, просят счёт до пятницы"})
            await w.call(owner, "POST", f"/clients/{cid}/interactions", json={"kind": "note", "body": "Интересует онлайн-запись, вернуться через месяц"})


def enable_e2e(w: World, app) -> None:
    """Real Tasks in the loop: JWT auth (shared OFFICE_JWT_SECRET), real workspace router, no fake card lookup.

    GET /dev/login/{name} returns an access token for a seeded user; put it into cookie wcb_access.
    """
    from fastapi import HTTPException
    from app import models
    from app.routers import clients as clients_router, workspaces
    from app.security import access_cookie_name, create_access_token, decode_token

    app.include_router(workspaces.router, prefix="/api/v1")
    app.dependency_overrides.pop(clients_router.card_lookup, None)

    async def jwt_user(request: Request):
        auth = request.headers.get("authorization") or ""
        token = auth[7:].strip() if auth.lower().startswith("bearer ") else request.cookies.get(access_cookie_name())
        if not token:
            raise HTTPException(401, "Not authenticated")
        try:
            claims = decode_token(token, expected_type="access")
        except Exception:
            raise HTTPException(401, "Not authenticated") from None
        async with w.sessions() as db:
            user = await db.get(models.User, claims["sub"])
        if user is None:
            raise HTTPException(401, "Not authenticated")
        return user

    app.dependency_overrides[get_current_user] = jwt_user

    @app.get("/dev/login/{name}")
    async def dev_login(name: str):
        return {"token": create_access_token(w.users[name]), "id": w.users[name].id}


async def main(port: int) -> None:
    w = await World().start()
    await seed(w)
    app = w.app

    @app.get("/api/v1/auth/me")
    async def me(user=Depends(get_current_user)):
        return user_out(user)

    @app.get("/api/v1/users/directory")
    async def directory(user=Depends(get_current_user)):
        return [{"id": u.id, "email": u.email, "name": u.name, "first_name": u.name.capitalize()}
                for u in w.users.values() if u.org_id == user.org_id]

    if os.environ.get("DEV_E2E") == "1":
        enable_e2e(w, app)

    server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning"))
    await server.serve()


if __name__ == "__main__":
    asyncio.run(main(int(sys.argv[1]) if len(sys.argv) > 1 else 8010))
