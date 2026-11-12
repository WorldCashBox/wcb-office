"""The single visibility layer for clients.

Every Clients endpoint goes through ClientAccess: `clause()` for lists and
`allows()` for one row. Turning on the restricted mode (org setting
`clients.settings`) therefore needs no endpoint changes.

Level comes from the workspace policy (module `clients`: read / write / manage).
The engineer view is deliberately outside this layer: it is a separate,
whitelisted projection reachable from a task, not a client card.
"""

from __future__ import annotations

from dataclasses import dataclass

from fastapi import HTTPException, status
from sqlalchemy import and_, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.dependencies import require_org_slug
from app.models import Client, ClientAccessGrant, OrgSetting, User
from app.roles import is_admin_user_role
from app.services import audit
from app.tenant_gates import modules_for_org

SETTINGS_KEY = "clients.settings"
MODE_ALL = "all"
MODE_OWN_AND_GRANTED = "own_and_granted"
MODES = frozenset({MODE_ALL, MODE_OWN_AND_GRANTED})
RANK = {"read": 1, "write": 2, "manage": 3}


@dataclass(frozen=True)
class ClientAccess:
    org_id: str
    user_id: str
    level: str  # read | write | manage
    mode: str = MODE_ALL

    @property
    def can_manage(self) -> bool:
        return self.level == "manage"

    @property
    def restricted(self) -> bool:
        return self.mode == MODE_OWN_AND_GRANTED and not self.can_manage

    def allows(self, *, owner_id: str | None, grant: str | None, need: str) -> bool:
        """Can this user perform `need` on a client with this owner and grant?"""
        if self.can_manage:
            return True
        if RANK[self.level] < RANK[need]:
            return False  # a role never gains rights from a grant
        if not self.restricted:
            return True
        if owner_id is not None and owner_id == self.user_id:
            return True
        return grant is not None and RANK[grant] >= RANK[need]

    def clause(self):
        """SQL condition: live clients of this org the user may read."""
        base = and_(Client.org_id == self.org_id, Client.deleted_at.is_(None))
        if not self.restricted:
            return base
        granted = select(ClientAccessGrant.client_id).where(
            ClientAccessGrant.user_id == self.user_id,
            ClientAccessGrant.org_id == self.org_id,
        )
        return and_(base, or_(Client.owner_id == self.user_id, Client.id.in_(granted)))


async def org_settings(db: AsyncSession, org_id: str) -> dict:
    row = (
        await db.execute(
            select(OrgSetting).where(OrgSetting.org_id == org_id, OrgSetting.key == SETTINGS_KEY)
        )
    ).scalar_one_or_none()
    value = dict(row.value or {}) if row else {}
    if value.get("visibility_mode") not in MODES:
        value["visibility_mode"] = MODE_ALL
    return value


async def _level(db: AsyncSession, user: User) -> str | None:
    if is_admin_user_role(user.role):
        return "manage"
    # Imported lazily: routers.workspaces imports dependencies which import this layer's neighbours.
    from app.routers.workspaces import current_workspace

    policy = await current_workspace(db, user)
    if policy.roles:
        for action in ("manage", "write", "read"):
            if policy.allows("clients", action):
                return action
        return None
    # No workspace assignment yet: fall back to the legacy module grant.
    if "clients" in modules_for_org(user.modules or [], org_id=user.org_id):
        return "write" if user.role == "manager" else "read"
    return None


async def load_access(db: AsyncSession, user: User) -> ClientAccess:
    slug = require_org_slug(user)
    level = await _level(db, user)
    if level is None:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Нет доступа к клиентам")
    settings = await org_settings(db, slug)
    return ClientAccess(
        org_id=slug, user_id=user.id, level=level, mode=settings["visibility_mode"]
    )


async def grant_of(db: AsyncSession, access: ClientAccess, client_id: str) -> str | None:
    if not access.restricted:
        return None
    return (
        await db.execute(
            select(ClientAccessGrant.level).where(
                ClientAccessGrant.client_id == client_id,
                ClientAccessGrant.user_id == access.user_id,
            )
        )
    ).scalar_one_or_none()


async def get_client(
    db: AsyncSession, access: ClientAccess, client_id: str, need: str = "read"
) -> Client:
    """Load one client through the visibility layer.

    Not visible (other org, deleted, hidden by the mode) → 404, so existence
    is not leaked. Visible but not allowed to `need` → 403.
    """
    client = (
        await db.execute(
            select(Client).where(Client.id == client_id, Client.org_id == access.org_id,
                                 Client.deleted_at.is_(None))
        )
    ).scalar_one_or_none()
    grant = await grant_of(db, access, client_id) if client else None
    if client is not None and not access.allows(owner_id=client.owner_id, grant=grant, need="read"):
        # Someone reached for a client that exists but is closed to them: leave a trace, answer "not found".
        await audit.record(db, action="clients.access_denied", actor_id=access.user_id,
                           org_id=access.org_id, entity_type="client", entity_id=client_id)
        await db.commit()
        client = None
    if client is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Клиент не найден")
    if need != "read" and not access.allows(owner_id=client.owner_id, grant=grant, need=need):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Недостаточно прав")
    return client
