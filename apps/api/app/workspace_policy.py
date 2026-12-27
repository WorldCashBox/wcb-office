"""Organization workspace policy, independent of storage and legacy role names.

An active workspace changes presentation, never the union of assigned rights.
This module does not authorize requests until integrated by the domain APIs.
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.tenant_gates import modules_for_org

Action = Literal["read", "write", "manage", "secrets", "send"]
OrganizationAction = Literal["manage_members", "manage_roles", "manage_departments"]
TaskView = Literal["plan", "board", "table", "calendar", "digest"]


class WorkspaceDefaults(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    modules: tuple[str, ...] = ()
    home: str = "/tasks"
    tasks_view: TaskView = "plan"
    tasks_filter: Literal["self", "department", "organization"] = "self"

    @model_validator(mode="after")
    def local_home(self) -> WorkspaceDefaults:
        if not self.home.startswith("/") or self.home.startswith("//") or "\\" in self.home:
            raise ValueError("Workspace home must be a local path")
        return self


class WorkspaceRole(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    key: str = Field(pattern=r"^[a-z][a-z0-9-]{0,49}$")
    title: str = Field(min_length=1, max_length=100)
    organization: str = Field(min_length=1, max_length=100)
    # Full tenant access does not grant platform administration.
    full_access: bool = False
    permissions: dict[str, frozenset[Action]] = Field(default_factory=dict)
    organization_actions: frozenset[OrganizationAction] = frozenset()
    defaults: WorkspaceDefaults = Field(default_factory=WorkspaceDefaults)


class WorkspacePolicy(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)

    organization: str
    roles: tuple[WorkspaceRole, ...]
    active_role: str | None
    modules: tuple[str, ...]
    visible_modules: tuple[str, ...]
    permissions: dict[str, frozenset[Action]]
    organization_actions: frozenset[OrganizationAction]
    defaults: WorkspaceDefaults

    def allows(self, module: str, action: Action) -> bool:
        return module in self.modules and action in self.permissions.get(module, ())

    def allows_organization(self, action: OrganizationAction) -> bool:
        return action in self.organization_actions


ALL_ACTIONS: frozenset[Action] = frozenset({"read", "write", "manage", "secrets", "send"})
ALL_ORGANIZATION_ACTIONS: frozenset[OrganizationAction] = frozenset({
    "manage_members", "manage_roles", "manage_departments",
})


def resolve_workspace_policy(
    *,
    organization: str,
    catalog: list[WorkspaceRole],
    assigned: list[str],
    entitled_modules: set[str],
    active_role: str | None = None,
) -> WorkspacePolicy:
    """Resolve already verified membership assignments; unknown assignments fail closed.

    The caller must load assignments for the authenticated membership, never
    accept them from a self-service request. Object scopes remain domain checks.
    """
    by_key: dict[str, WorkspaceRole] = {}
    for role in catalog:
        if role.organization != organization:
            raise ValueError("Cross-organization role")
        if role.key in by_key:
            raise ValueError("Duplicate role key")
        by_key[role.key] = role
    keys = list(dict.fromkeys(assigned))
    if any(key not in by_key for key in keys):
        raise ValueError("Unknown assigned role")
    if active_role is not None and active_role not in keys:
        raise ValueError("Workspace is not assigned")
    selected = active_role or (keys[0] if keys else None)
    roles = tuple(by_key[key] for key in keys)
    entitled = set(modules_for_org(sorted(entitled_modules), org_id=organization))
    permissions: dict[str, frozenset[Action]] = {}
    organization_actions: frozenset[OrganizationAction] = frozenset()
    for role in roles:
        organization_actions |= ALL_ORGANIZATION_ACTIONS if role.full_access else role.organization_actions
        for module in entitled:
            actions = ALL_ACTIONS if role.full_access else role.permissions.get(module, frozenset())
            if actions:
                permissions[module] = permissions.get(module, frozenset()) | actions
    defaults = by_key[selected].defaults if selected else WorkspaceDefaults()
    # The menu belongs to the active role. Rights come from all assigned roles.
    visible = tuple(dict.fromkeys(m for m in defaults.modules if m in permissions))
    if selected and by_key[selected].full_access:
        # Administrators see newly connected modules without editing their preset.
        visible = tuple(dict.fromkeys((*visible, *sorted(permissions))))
    return WorkspacePolicy(
        organization=organization,
        roles=roles,
        active_role=selected,
        modules=tuple(sorted(permissions)),
        visible_modules=visible,
        permissions=permissions,
        organization_actions=organization_actions,
        defaults=defaults,
    )


def default_workspace_roles(organization: str) -> list[WorkspaceRole]:
    """Fresh, editable presets; WCB's internal roles never leak into other tenants."""
    def role(key: str, title: str, modules: tuple[str, ...], *, full: bool = False,
             view: TaskView = "plan", chat_send: bool = False, read_only: tuple[str, ...] = ()) -> WorkspaceRole:
        permissions: dict[str, frozenset[Action]] = {
            module: frozenset({"read"}) if module in read_only else frozenset({"read", "write"}) for module in modules
        }
        if "chat" in permissions:
            permissions["chat"] = frozenset({"read", "send"} if chat_send else {"read"})
        return WorkspaceRole(
            key=key, title=title, organization=organization, full_access=full,
            permissions=permissions,
            defaults=WorkspaceDefaults(modules=modules, tasks_view=view),
        )

    common = [
        role("administrator", "Администратор", ("board", "sites", "deals", "clients", "requests"), full=True),
        role("manager", "Менеджер", ("board", "deals", "clients", "requests")),
    ]
    if organization != "wcb":
        return common + [
            role("developer", "Разработчик", ("board", "sites"), view="board"),
        ]
    all_modules = ("board", "knowledge", "deals", "clients", "requests", "chat", "help", "sites", "content", "analytics", "mailings", "finance")
    common[0] = role("administrator", "Администратор", all_modules, full=True)
    common[1] = role("manager", "Менеджер", ("board", "deals", "clients", "requests", "knowledge", "chat", "help"), chat_send=True)
    return common + [
        role("leader", "Руководитель", all_modules, full=True),
        role("developer", "Разработчик", ("board", "knowledge", "deals", "chat", "help"), view="board"),
        role("engineer", "Инженер", ("board", "knowledge", "deals", "chat", "help"), view="table"),
        role("marketer", "Маркетолог", ("sites", "content", "analytics", "board", "help")),
        # Temporary staff: tasks only (Tasks puts unknown roles on the development board).
        # Internal messages need no module, so they stay available.
        role("intern", "??????????", ("board", "help"), view="board", read_only=("help",)),
    ]


def legacy_role_for_workspaces(roles: list[WorkspaceRole], *, admin: bool = False) -> str:
    """Compatibility projection of assigned workspaces onto User.role.

    admin  - an explicit administrator or any full-access workspace;
    manager - may change data outside Tasks (deals, clients, knowledge, chat messages);
    viewer - everything else, e.g. tasks only.
    """
    if admin or any(role.full_access for role in roles):
        return "admin"
    for role in roles:
        for module, actions in role.permissions.items():
            if module != "board" and actions & {"write", "manage", "secrets", "send"}:
                return "manager"
    return "viewer"
