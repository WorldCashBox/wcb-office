from __future__ import annotations

from collections import defaultdict
from datetime import UTC, datetime
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.crypto import decrypt_secret, encrypt_secret
from app.database import get_db
from app.dependencies import can_see_secrets, get_current_user, require_modules, require_roles, require_wcb_org_user
from app.models import (
    Access,
    Counterparty,
    IntegrationSnapshot,
    Project,
    ProjectBoardLink,
    Resource,
    ResourceLink,
    User,
)
from app.services import audit as audit_svc
from app.services import beget as beget_svc
from app.services import integration_alerts
from app.services import match as match_svc
from app.services import regru as regru_svc
from app.services import wazzup as wazzup_svc
from app.schemas import (
    AccessIn,
    AccessOut,
    AccessSecretOut,
    AccessUpdateIn,
    BoardLinksPutIn,
    BoardProjectLinkOut,
    CounterpartyDetailOut,
    CounterpartyIn,
    CounterpartyOut,
    GraphEdgeOut,
    GraphNodeOut,
    GraphOut,
    IntegrationSnapshotOut,
    KbLinksPutIn,
    KbProjectLinkOut,
    LinkedByRole,
    ProjectDetailOut,
    ProjectIn,
    ProjectOut,
    ResourceIn,
    ResourceLinkIn,
    ResourceLinkOut,
    ResourceOut,
)

ROLE_EDGE_LABELS = {
    "hosted_at": "хостинг",
    "registered_at": "регистратор",
    "uses": "использует",
    "dns_at": "DNS",
    "account_of": "кабинет",
    "client": "заказчик",
    "belongs_to": "в проекте",
    "board_project": "Задачи",
}

router = APIRouter(
    prefix="/knowledge",
    tags=["knowledge"],
    dependencies=[Depends(require_modules("knowledge")), Depends(require_wcb_org_user)],
)

PROVIDER_BY_CP_NAME = {
    "beget": "beget",
    "reg.ru": "regru",
    "regru": "regru",
    "wazzup": "wazzup",
}

LIVE_PROVIDERS = ("beget", "regru", "wazzup")



def _access_out(
    row: Access,
    *,
    reveal: bool,
    resource_name: str | None = None,
    show_credentials: bool = True,
) -> AccessOut:
    return AccessOut(
        id=row.id,
        resource_id=row.resource_id,
        label=row.label,
        login=row.login if show_credentials else "",
        url=row.url,
        instructions=row.instructions,
        has_secret=bool(row.secret_encrypted) if show_credentials else False,
        secret=(
            decrypt_secret(row.secret_encrypted)
            if reveal and show_credentials and row.secret_encrypted
            else None
        ),
        resource_name=resource_name,
        created_at=row.created_at,
    )


def _resource_out(
    row: Resource,
    *,
    outbound_links: list[ResourceLinkOut] | None = None,
) -> ResourceOut:
    return ResourceOut(
        id=row.id,
        name=row.name,
        type=row.type,
        url=row.url,
        summary=getattr(row, "summary", "") or "",
        purpose=getattr(row, "purpose", "") or "",
        notes=row.notes,
        is_ours=row.is_ours,
        counterparty_id=row.counterparty_id,
        project_id=row.project_id,
        stack_order=getattr(row, "stack_order", 0) or 0,
        created_at=row.created_at,
        project_name=row.project.name if row.project else None,
        counterparty_name=row.counterparty.name if row.counterparty else None,
        outbound_links=outbound_links or [],
    )


def _project_out(row: Project) -> ProjectOut:
    return ProjectOut(
        id=row.id,
        name=row.name,
        kind=row.kind,
        scope=getattr(row, "scope", "") or "internal",
        status=getattr(row, "status", "") or "active",
        summary=getattr(row, "summary", "") or "",
        purpose=getattr(row, "purpose", "") or "",
        notes=row.notes,
        manager=getattr(row, "manager", "") or "",
        executor=getattr(row, "executor", "") or "",
        repo_url=getattr(row, "repo_url", "") or "",
        chat_url=getattr(row, "chat_url", "") or "",
        created_at=row.created_at,
    )


def _board_link_out(row: ProjectBoardLink) -> BoardProjectLinkOut:
    return BoardProjectLinkOut(
        id=row.board_project_id,
        title=row.board_project_title or row.board_project_id,
    )


async def _list_board_links(db: AsyncSession, project_id: str) -> list[ProjectBoardLink]:
    return list(
        (
            await db.execute(
                select(ProjectBoardLink)
                .where(
                    ProjectBoardLink.deleted_at.is_(None),
                    ProjectBoardLink.project_id == project_id,
                )
                .order_by(ProjectBoardLink.board_project_title, ProjectBoardLink.board_project_id)
            )
        )
        .scalars()
        .all()
    )


async def _replace_board_links(
    db: AsyncSession,
    project_id: str,
    items: list[tuple[str, str]],
) -> list[ProjectBoardLink]:
    """Replace active board links for a KB project. items = [(board_id, title), ...]."""
    desired: dict[str, str] = {}
    for board_id, title in items:
        bid = (board_id or "").strip()
        if not bid:
            continue
        desired[bid] = (title or "").strip() or bid

    existing = list(
        (
            await db.execute(
                select(ProjectBoardLink).where(ProjectBoardLink.project_id == project_id)
            )
        )
        .scalars()
        .all()
    )
    by_board = {row.board_project_id: row for row in existing}
    now = datetime.now(UTC)

    for row in existing:
        if row.board_project_id not in desired and row.deleted_at is None:
            row.deleted_at = now

    result: list[ProjectBoardLink] = []
    for board_id, title in desired.items():
        row = by_board.get(board_id)
        if row:
            row.deleted_at = None
            row.board_project_title = title
        else:
            row = ProjectBoardLink(
                project_id=project_id,
                board_project_id=board_id,
                board_project_title=title,
            )
            db.add(row)
            by_board[board_id] = row
        result.append(row)

    await db.flush()
    return sorted(result, key=lambda r: (r.board_project_title or "", r.board_project_id))


async def _replace_kb_links_for_board(
    db: AsyncSession,
    board_project_id: str,
    board_project_title: str,
    kb_project_ids: list[str],
) -> list[tuple[ProjectBoardLink, Project]]:
    """Replace KB project links for one board project."""
    bid = board_project_id.strip()
    title_in = (board_project_title or "").strip()
    desired = {pid.strip() for pid in kb_project_ids if pid and pid.strip()}

    if desired:
        projects = list(
            (
                await db.execute(
                    select(Project).where(Project.id.in_(desired), Project.deleted_at.is_(None))
                )
            )
            .scalars()
            .all()
        )
        found = {p.id for p in projects}
        missing = desired - found
        if missing:
            raise HTTPException(
                status_code=404,
                detail=f"KB projects not found: {', '.join(sorted(missing))}",
            )
        project_by_id = {p.id: p for p in projects}
    else:
        project_by_id = {}

    existing = list(
        (
            await db.execute(
                select(ProjectBoardLink).where(ProjectBoardLink.board_project_id == bid)
            )
        )
        .scalars()
        .all()
    )
    by_project = {row.project_id: row for row in existing}
    now = datetime.now(UTC)
    fallback_title = title_in
    if not fallback_title:
        for row in existing:
            if row.board_project_title:
                fallback_title = row.board_project_title
                break
    if not fallback_title:
        fallback_title = bid

    for row in existing:
        if row.project_id not in desired and row.deleted_at is None:
            row.deleted_at = now

    result: list[tuple[ProjectBoardLink, Project]] = []
    for project_id in desired:
        row = by_project.get(project_id)
        if row:
            row.deleted_at = None
            if title_in:
                row.board_project_title = title_in
            elif not row.board_project_title:
                row.board_project_title = fallback_title
        else:
            row = ProjectBoardLink(
                project_id=project_id,
                board_project_id=bid,
                board_project_title=fallback_title,
            )
            db.add(row)
        result.append((row, project_by_id[project_id]))

    await db.flush()
    result.sort(key=lambda pair: pair[1].name)
    return result


def _counterparty_out(row: Counterparty) -> CounterpartyOut:
    return CounterpartyOut(
        id=row.id,
        name=row.name,
        type=row.type,
        contacts=row.contacts,
        summary=getattr(row, "summary", "") or "",
        purpose=getattr(row, "purpose", "") or "",
        notes=row.notes,
        created_at=row.created_at,
    )


def _link_out(link: ResourceLink) -> ResourceLinkOut:
    res = link.resource
    return ResourceLinkOut(
        id=link.id,
        resource_id=link.resource_id,
        role=link.role,
        counterparty_id=link.counterparty_id,
        target_resource_id=link.target_resource_id,
        resource_name=res.name if res else None,
        resource_type=res.type if res else None,
        resource_url=res.url if res else None,
        project_id=res.project_id if res else None,
        project_name=res.project.name if res and res.project else None,
        counterparty_name=link.counterparty.name if link.counterparty else None,
        target_resource_name=link.target_resource.name if link.target_resource else None,
        created_at=link.created_at,
    )


async def _get_snapshot(db: AsyncSession, provider: str) -> IntegrationSnapshot | None:
    return (
        await db.execute(select(IntegrationSnapshot).where(IntegrationSnapshot.provider == provider))
    ).scalar_one_or_none()


async def _upsert_snapshot(
    db: AsyncSession,
    provider: str,
    *,
    payload: dict[str, Any] | None = None,
    error: str = "",
) -> IntegrationSnapshot:
    row = await _get_snapshot(db, provider)
    if not row:
        row = IntegrationSnapshot(provider=provider)
        db.add(row)
    row.fetched_at = datetime.now(UTC)
    row.payload = payload or {}
    row.error = error
    await db.commit()
    await db.refresh(row)
    return row


# —— Counterparties ——


@router.get("/counterparties", response_model=list[CounterpartyOut])
async def list_counterparties(
    q: str | None = None,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[CounterpartyOut]:
    stmt = select(Counterparty).where(Counterparty.deleted_at.is_(None)).order_by(Counterparty.name)
    if q:
        like = f"%{q}%"
        stmt = stmt.where(
            or_(
                Counterparty.name.ilike(like),
                Counterparty.notes.ilike(like),
                Counterparty.summary.ilike(like),
                Counterparty.purpose.ilike(like),
            )
        )
    rows = (await db.execute(stmt)).scalars().all()
    return [_counterparty_out(r) for r in rows]


@router.post("/counterparties", response_model=CounterpartyOut)
async def create_counterparty(
    payload: CounterpartyIn,
    user: User = Depends(require_roles("admin", "manager")),
    db: AsyncSession = Depends(get_db),
) -> CounterpartyOut:
    row = Counterparty(**payload.model_dump())
    db.add(row)
    await db.flush()
    await audit_svc.record(
        db,
        action="create",
        actor=user,
        entity_type="counterparty",
        entity_id=row.id,
        meta={"name": row.name, "type": row.type},
    )
    await db.commit()
    await db.refresh(row)
    return _counterparty_out(row)


@router.get("/counterparties/{item_id}", response_model=CounterpartyDetailOut)
async def get_counterparty(
    item_id: str,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> CounterpartyDetailOut:
    row = await db.get(Counterparty, item_id)
    if not row or row.deleted_at:
        raise HTTPException(status_code=404, detail="Not found")

    owned = (
        await db.execute(
            select(Resource)
            .where(Resource.deleted_at.is_(None), Resource.counterparty_id == item_id)
            .options(selectinload(Resource.project), selectinload(Resource.counterparty))
            .order_by(Resource.name)
        )
    ).scalars().all()

    links = (
        await db.execute(
            select(ResourceLink)
            .where(ResourceLink.deleted_at.is_(None), ResourceLink.counterparty_id == item_id)
            .options(
                selectinload(ResourceLink.resource).selectinload(Resource.project),
                selectinload(ResourceLink.counterparty),
                selectinload(ResourceLink.target_resource),
            )
            .order_by(ResourceLink.role, ResourceLink.created_at)
        )
    ).scalars().all()

    by_role: dict[str, list[ResourceLinkOut]] = defaultdict(list)
    project_map: dict[str, Project] = {}
    for link in links:
        by_role[link.role].append(_link_out(link))
        if link.resource and link.resource.project and not link.resource.project.deleted_at:
            project_map[link.resource.project.id] = link.resource.project

    for res in owned:
        if res.project and not res.project.deleted_at:
            project_map[res.project.id] = res.project

    resource_by_id: dict[str, Resource] = {r.id: r for r in owned}
    for link in links:
        if link.resource and not link.resource.deleted_at:
            resource_by_id[link.resource.id] = link.resource

    access_rows: list[Access] = []
    if resource_by_id:
        access_rows = (
            await db.execute(
                select(Access)
                .where(
                    Access.deleted_at.is_(None),
                    Access.resource_id.in_(list(resource_by_id.keys())),
                )
                .order_by(Access.label)
            )
        ).scalars().all()

    provider = PROVIDER_BY_CP_NAME.get(row.name.strip().lower())
    live: dict[str, Any] | None = None
    unmatched: list[dict[str, Any]] = []
    show_creds = can_see_secrets(user)
    if provider and show_creds:
        snap = await _get_snapshot(db, provider)
        if snap:
            live = {
                "provider": snap.provider,
                "fetched_at": snap.fetched_at.isoformat() if snap.fetched_at else None,
                "error": snap.error,
                "payload": snap.payload or {},
            }
            items = (snap.payload or {}).get("items") or []
            linked_resources = [link.resource for link in links if link.resource] + list(owned)
            if provider == "regru":
                unmatched = match_svc.unmatched_regru(items, linked_resources)
            elif provider == "beget":
                unmatched = match_svc.unmatched_beget(items, linked_resources)
            elif provider == "wazzup":
                unmatched = match_svc.unmatched_wazzup(items, linked_resources)

    return CounterpartyDetailOut(
        id=row.id,
        name=row.name,
        type=row.type,
        contacts=row.contacts,
        summary=getattr(row, "summary", "") or "",
        purpose=getattr(row, "purpose", "") or "",
        notes=row.notes,
        created_at=row.created_at,
        owned_resources=[_resource_out(r) for r in owned],
        links_by_role=[LinkedByRole(role=role, items=items) for role, items in sorted(by_role.items())],
        projects=[_project_out(p) for p in sorted(project_map.values(), key=lambda p: p.name)],
        accesses=[
            _access_out(
                a,
                reveal=False,
                resource_name=(resource_by_id[a.resource_id].name if a.resource_id in resource_by_id else None),
                show_credentials=show_creds,
            )
            for a in access_rows
        ],
        live=live,
        unmatched=unmatched,
    )


@router.patch("/counterparties/{item_id}", response_model=CounterpartyOut)
async def update_counterparty(
    item_id: str,
    payload: CounterpartyIn,
    user: User = Depends(require_roles("admin", "manager")),
    db: AsyncSession = Depends(get_db),
) -> CounterpartyOut:
    row = await db.get(Counterparty, item_id)
    if not row or row.deleted_at:
        raise HTTPException(status_code=404, detail="Not found")
    for k, v in payload.model_dump().items():
        setattr(row, k, v)
    await audit_svc.record(
        db,
        action="update",
        actor=user,
        entity_type="counterparty",
        entity_id=row.id,
        meta={"name": row.name, "type": row.type},
    )
    await db.commit()
    await db.refresh(row)
    return _counterparty_out(row)


@router.delete("/counterparties/{item_id}")
async def delete_counterparty(
    item_id: str,
    user: User = Depends(require_roles("admin", "manager")),
    db: AsyncSession = Depends(get_db),
) -> dict:
    row = await db.get(Counterparty, item_id)
    if not row or row.deleted_at:
        raise HTTPException(status_code=404, detail="Not found")
    row.deleted_at = datetime.now(UTC)
    await audit_svc.record(
        db,
        action="delete",
        actor=user,
        entity_type="counterparty",
        entity_id=row.id,
        meta={"name": row.name},
    )
    await db.commit()
    return {"ok": True}


# —— Projects ——


@router.get("/projects", response_model=list[ProjectOut])
async def list_projects(
    q: str | None = None,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[ProjectOut]:
    stmt = select(Project).where(Project.deleted_at.is_(None)).order_by(Project.name)
    if q:
        like = f"%{q}%"
        stmt = stmt.where(
            or_(
                Project.name.ilike(like),
                Project.notes.ilike(like),
                Project.summary.ilike(like),
                Project.purpose.ilike(like),
            )
        )
    rows = (await db.execute(stmt)).scalars().all()
    return [_project_out(r) for r in rows]


@router.post("/projects", response_model=ProjectOut)
async def create_project(
    payload: ProjectIn,
    user: User = Depends(require_roles("admin", "manager")),
    db: AsyncSession = Depends(get_db),
) -> ProjectOut:
    row = Project(**payload.model_dump())
    db.add(row)
    await db.flush()
    await audit_svc.record(
        db,
        action="create",
        actor=user,
        entity_type="project",
        entity_id=row.id,
        meta={"name": row.name, "kind": row.kind},
    )
    await db.commit()
    await db.refresh(row)
    return _project_out(row)


@router.get("/projects/{item_id}", response_model=ProjectDetailOut)
async def get_project(
    item_id: str,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> ProjectDetailOut:
    row = await db.get(Project, item_id)
    if not row or row.deleted_at:
        raise HTTPException(status_code=404, detail="Not found")

    resources = (
        await db.execute(
            select(Resource)
            .where(Resource.deleted_at.is_(None), Resource.project_id == item_id)
            .options(selectinload(Resource.project), selectinload(Resource.counterparty))
            .order_by(Resource.stack_order, Resource.name)
        )
    ).scalars().all()

    resource_ids = [r.id for r in resources]
    links: list[ResourceLink] = []
    if resource_ids:
        links = (
            await db.execute(
                select(ResourceLink)
                .where(ResourceLink.deleted_at.is_(None), ResourceLink.resource_id.in_(resource_ids))
                .options(
                    selectinload(ResourceLink.resource).selectinload(Resource.project),
                    selectinload(ResourceLink.counterparty),
                    selectinload(ResourceLink.target_resource),
                )
            )
        ).scalars().all()

    links_by_resource: dict[str, list[ResourceLinkOut]] = defaultdict(list)
    for link in links:
        links_by_resource[link.resource_id].append(_link_out(link))

    cp_map: dict[str, Counterparty] = {}
    for res in resources:
        if res.counterparty and not res.counterparty.deleted_at:
            cp_map[res.counterparty.id] = res.counterparty
    for link in links:
        if link.counterparty and not link.counterparty.deleted_at:
            cp_map[link.counterparty.id] = link.counterparty

    board_links = await _list_board_links(db, item_id)

    return ProjectDetailOut(
        **_project_out(row).model_dump(),
        resources=[
            _resource_out(r, outbound_links=links_by_resource.get(r.id, [])) for r in resources
        ],
        counterparties=[_counterparty_out(c) for c in sorted(cp_map.values(), key=lambda c: c.name)],
        links=[_link_out(l) for l in links],
        board_links=[_board_link_out(b) for b in board_links],
    )


@router.patch("/projects/{item_id}", response_model=ProjectOut)
async def update_project(
    item_id: str,
    payload: ProjectIn,
    user: User = Depends(require_roles("admin", "manager")),
    db: AsyncSession = Depends(get_db),
) -> ProjectOut:
    row = await db.get(Project, item_id)
    if not row or row.deleted_at:
        raise HTTPException(status_code=404, detail="Not found")
    for k, v in payload.model_dump().items():
        setattr(row, k, v)
    await audit_svc.record(
        db,
        action="update",
        actor=user,
        entity_type="project",
        entity_id=row.id,
        meta={"name": row.name, "kind": row.kind},
    )
    await db.commit()
    await db.refresh(row)
    return _project_out(row)


@router.delete("/projects/{item_id}")
async def delete_project(
    item_id: str,
    user: User = Depends(require_roles("admin", "manager")),
    db: AsyncSession = Depends(get_db),
) -> dict:
    row = await db.get(Project, item_id)
    if not row or row.deleted_at:
        raise HTTPException(status_code=404, detail="Not found")
    now = datetime.now(UTC)
    row.deleted_at = now
    links = (
        await db.execute(
            select(ProjectBoardLink).where(
                ProjectBoardLink.project_id == item_id,
                ProjectBoardLink.deleted_at.is_(None),
            )
        )
    ).scalars().all()
    for link in links:
        link.deleted_at = now
    await audit_svc.record(
        db,
        action="delete",
        actor=user,
        entity_type="project",
        entity_id=row.id,
        meta={"name": row.name},
    )
    await db.commit()
    return {"ok": True}


@router.get("/projects/{item_id}/board-links", response_model=list[BoardProjectLinkOut])
async def list_project_board_links(
    item_id: str,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[BoardProjectLinkOut]:
    row = await db.get(Project, item_id)
    if not row or row.deleted_at:
        raise HTTPException(status_code=404, detail="Not found")
    links = await _list_board_links(db, item_id)
    return [_board_link_out(l) for l in links]


@router.put("/projects/{item_id}/board-links", response_model=list[BoardProjectLinkOut])
async def put_project_board_links(
    item_id: str,
    payload: BoardLinksPutIn,
    user: User = Depends(require_roles("admin", "manager")),
    db: AsyncSession = Depends(get_db),
) -> list[BoardProjectLinkOut]:
    row = await db.get(Project, item_id)
    if not row or row.deleted_at:
        raise HTTPException(status_code=404, detail="Not found")
    links = await _replace_board_links(
        db,
        item_id,
        [(item.id, item.title) for item in payload.items],
    )
    await audit_svc.record(
        db,
        action="update",
        actor=user,
        entity_type="project_board_links",
        entity_id=item_id,
        meta={"count": len(links), "board_ids": [l.board_project_id for l in links]},
    )
    await db.commit()
    refreshed = await _list_board_links(db, item_id)
    return [_board_link_out(l) for l in refreshed]


@router.get(
    "/board-projects/{board_project_id}/kb-links",
    response_model=list[KbProjectLinkOut],
)
async def list_board_project_kb_links(
    board_project_id: str,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[KbProjectLinkOut]:
    links = (
        await db.execute(
            select(ProjectBoardLink)
            .where(
                ProjectBoardLink.deleted_at.is_(None),
                ProjectBoardLink.board_project_id == board_project_id,
            )
            .options(selectinload(ProjectBoardLink.project))
            .order_by(ProjectBoardLink.created_at)
        )
    ).scalars().all()
    out: list[KbProjectLinkOut] = []
    for link in links:
        if link.project and not link.project.deleted_at:
            out.append(KbProjectLinkOut(id=link.project.id, name=link.project.name))
    out.sort(key=lambda x: x.name)
    return out


@router.put(
    "/board-projects/{board_project_id}/kb-links",
    response_model=list[KbProjectLinkOut],
)
async def put_board_project_kb_links(
    board_project_id: str,
    payload: KbLinksPutIn,
    user: User = Depends(require_roles("admin", "manager")),
    db: AsyncSession = Depends(get_db),
) -> list[KbProjectLinkOut]:
    pairs = await _replace_kb_links_for_board(
        db,
        board_project_id,
        payload.board_title,
        [item.id for item in payload.items],
    )
    await audit_svc.record(
        db,
        action="update",
        actor=user,
        entity_type="board_project_kb_links",
        entity_id=board_project_id,
        meta={"count": len(pairs), "kb_ids": [p.id for _, p in pairs]},
    )
    await db.commit()
    return [KbProjectLinkOut(id=p.id, name=p.name) for _, p in pairs]


# —— Graph ——


@router.get("/graph", response_model=GraphOut)
async def get_graph(
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> GraphOut:
    projects = (
        await db.execute(select(Project).where(Project.deleted_at.is_(None)).order_by(Project.name))
    ).scalars().all()
    resources = (
        await db.execute(
            select(Resource)
            .where(Resource.deleted_at.is_(None))
            .options(selectinload(Resource.project), selectinload(Resource.counterparty))
            .order_by(Resource.stack_order, Resource.name)
        )
    ).scalars().all()
    counterparties = (
        await db.execute(
            select(Counterparty).where(Counterparty.deleted_at.is_(None)).order_by(Counterparty.name)
        )
    ).scalars().all()
    links = (
        await db.execute(
            select(ResourceLink)
            .where(ResourceLink.deleted_at.is_(None))
            .options(
                selectinload(ResourceLink.counterparty),
                selectinload(ResourceLink.target_resource),
            )
        )
    ).scalars().all()
    board_links = (
        await db.execute(
            select(ProjectBoardLink)
            .where(ProjectBoardLink.deleted_at.is_(None))
            .options(selectinload(ProjectBoardLink.project))
        )
    ).scalars().all()

    nodes: list[GraphNodeOut] = []
    edges: list[GraphEdgeOut] = []

    for p in projects:
        nodes.append(
            GraphNodeOut(
                id=f"project:{p.id}",
                kind="project",
                label=p.name,
                type=p.kind,
                href=f"/kb/projects/{p.id}",
                project_id=p.id,
                summary=getattr(p, "summary", "") or "",
            )
        )

    for c in counterparties:
        nodes.append(
            GraphNodeOut(
                id=f"counterparty:{c.id}",
                kind="counterparty",
                label=c.name,
                type=c.type,
                href=f"/kb/counterparties/{c.id}",
                summary=getattr(c, "summary", "") or "",
            )
        )

    for r in resources:
        nodes.append(
            GraphNodeOut(
                id=f"resource:{r.id}",
                kind="resource",
                label=r.name,
                type=r.type,
                href=f"/kb/resources/{r.id}",
                project_id=r.project_id,
                summary=getattr(r, "summary", "") or "",
            )
        )
        if r.project_id:
            edges.append(
                GraphEdgeOut(
                    id=f"belongs:{r.id}",
                    source=f"project:{r.project_id}",
                    target=f"resource:{r.id}",
                    role="belongs_to",
                    label=ROLE_EDGE_LABELS["belongs_to"],
                )
            )
        if r.counterparty_id:
            edges.append(
                GraphEdgeOut(
                    id=f"owner:{r.id}",
                    source=f"resource:{r.id}",
                    target=f"counterparty:{r.counterparty_id}",
                    role="client",
                    label=ROLE_EDGE_LABELS["client"],
                )
            )

    for link in links:
        source = f"resource:{link.resource_id}"
        if link.counterparty_id:
            target = f"counterparty:{link.counterparty_id}"
        elif link.target_resource_id:
            target = f"resource:{link.target_resource_id}"
        else:
            continue
        edges.append(
            GraphEdgeOut(
                id=f"link:{link.id}",
                source=source,
                target=target,
                role=link.role,
                label=ROLE_EDGE_LABELS.get(link.role, link.role),
            )
        )

    board_nodes: dict[str, GraphNodeOut] = {}
    live_project_ids = {p.id for p in projects}
    for blink in board_links:
        if not blink.project_id or blink.project_id not in live_project_ids:
            continue
        if blink.project and blink.project.deleted_at:
            continue
        node_id = f"board_project:{blink.board_project_id}"
        if node_id not in board_nodes:
            board_nodes[node_id] = GraphNodeOut(
                id=node_id,
                kind="board_project",
                label=blink.board_project_title or blink.board_project_id,
                type="board",
                href=f"/tasks?project={blink.board_project_id}",
                summary="",
            )
        edges.append(
            GraphEdgeOut(
                id=f"board:{blink.id}",
                source=f"project:{blink.project_id}",
                target=node_id,
                role="board_project",
                label=ROLE_EDGE_LABELS["board_project"],
            )
        )
    nodes.extend(board_nodes.values())

    return GraphOut(nodes=nodes, edges=edges)


# —— Resources ——


@router.get("/resources", response_model=list[ResourceOut])
async def list_resources(
    q: str | None = None,
    ours: bool | None = None,
    counterparty_id: str | None = None,
    project_id: str | None = None,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[ResourceOut]:
    stmt = (
        select(Resource)
        .where(Resource.deleted_at.is_(None))
        .options(selectinload(Resource.project), selectinload(Resource.counterparty))
        .order_by(Resource.stack_order, Resource.name)
    )
    if ours is not None:
        stmt = stmt.where(Resource.is_ours.is_(ours))
    if counterparty_id:
        stmt = stmt.where(Resource.counterparty_id == counterparty_id)
    if project_id:
        stmt = stmt.where(Resource.project_id == project_id)
    if q:
        like = f"%{q}%"
        stmt = stmt.where(
            or_(
                Resource.name.ilike(like),
                Resource.notes.ilike(like),
                Resource.url.ilike(like),
                Resource.summary.ilike(like),
                Resource.purpose.ilike(like),
            )
        )
    rows = (await db.execute(stmt)).scalars().all()
    resource_ids = [r.id for r in rows]
    links_by_resource: dict[str, list[ResourceLinkOut]] = defaultdict(list)
    if resource_ids:
        links = (
            await db.execute(
                select(ResourceLink)
                .where(ResourceLink.deleted_at.is_(None), ResourceLink.resource_id.in_(resource_ids))
                .options(
                    selectinload(ResourceLink.resource).selectinload(Resource.project),
                    selectinload(ResourceLink.counterparty),
                    selectinload(ResourceLink.target_resource),
                )
            )
        ).scalars().all()
        for link in links:
            links_by_resource[link.resource_id].append(_link_out(link))
    return [_resource_out(r, outbound_links=links_by_resource.get(r.id, [])) for r in rows]


@router.get("/resources/{item_id}", response_model=ResourceOut)
async def get_resource(
    item_id: str,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> ResourceOut:
    try:
        row = (
            await db.execute(
                select(Resource)
                .where(Resource.id == item_id, Resource.deleted_at.is_(None))
                .options(selectinload(Resource.project), selectinload(Resource.counterparty))
            )
        ).scalar_one_or_none()
    except Exception:
        # Invalid UUID / DB cast errors → not found instead of 500
        await db.rollback()
        raise HTTPException(status_code=404, detail="Not found") from None
    if not row:
        raise HTTPException(status_code=404, detail="Not found")

    links = (
        await db.execute(
            select(ResourceLink)
            .where(ResourceLink.deleted_at.is_(None), ResourceLink.resource_id == item_id)
            .options(
                selectinload(ResourceLink.resource).selectinload(Resource.project),
                selectinload(ResourceLink.counterparty),
                selectinload(ResourceLink.target_resource),
            )
        )
    ).scalars().all()
    return _resource_out(row, outbound_links=[_link_out(l) for l in links])


@router.post("/resources", response_model=ResourceOut)
async def create_resource(
    payload: ResourceIn,
    user: User = Depends(require_roles("admin", "manager")),
    db: AsyncSession = Depends(get_db),
) -> ResourceOut:
    row = Resource(**payload.model_dump())
    db.add(row)
    await db.flush()
    await audit_svc.record(
        db,
        action="create",
        actor=user,
        entity_type="resource",
        entity_id=row.id,
        meta={"name": row.name, "type": row.type, "is_ours": row.is_ours},
    )
    await db.commit()
    await db.refresh(row, attribute_names=["project", "counterparty"])
    # reload relations
    row = (
        await db.execute(
            select(Resource)
            .where(Resource.id == row.id)
            .options(selectinload(Resource.project), selectinload(Resource.counterparty))
        )
    ).scalar_one()
    return _resource_out(row)


@router.patch("/resources/{item_id}", response_model=ResourceOut)
async def update_resource(
    item_id: str,
    payload: ResourceIn,
    user: User = Depends(require_roles("admin", "manager")),
    db: AsyncSession = Depends(get_db),
) -> ResourceOut:
    row = await db.get(Resource, item_id)
    if not row or row.deleted_at:
        raise HTTPException(status_code=404, detail="Not found")
    for k, v in payload.model_dump().items():
        setattr(row, k, v)
    await audit_svc.record(
        db,
        action="update",
        actor=user,
        entity_type="resource",
        entity_id=row.id,
        meta={"name": row.name, "type": row.type, "is_ours": row.is_ours},
    )
    await db.commit()
    row = (
        await db.execute(
            select(Resource)
            .where(Resource.id == item_id)
            .options(selectinload(Resource.project), selectinload(Resource.counterparty))
        )
    ).scalar_one()
    return _resource_out(row)


@router.delete("/resources/{item_id}")
async def delete_resource(
    item_id: str,
    user: User = Depends(require_roles("admin", "manager")),
    db: AsyncSession = Depends(get_db),
) -> dict:
    row = await db.get(Resource, item_id)
    if not row or row.deleted_at:
        raise HTTPException(status_code=404, detail="Not found")
    row.deleted_at = datetime.now(UTC)
    await audit_svc.record(
        db,
        action="delete",
        actor=user,
        entity_type="resource",
        entity_id=row.id,
        meta={"name": row.name},
    )
    await db.commit()
    return {"ok": True}


# —— Links ——


@router.get("/resources/{resource_id}/links", response_model=list[ResourceLinkOut])
async def list_resource_links(
    resource_id: str,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[ResourceLinkOut]:
    res = await db.get(Resource, resource_id)
    if not res or res.deleted_at:
        raise HTTPException(status_code=404, detail="Not found")
    links = (
        await db.execute(
            select(ResourceLink)
            .where(ResourceLink.deleted_at.is_(None), ResourceLink.resource_id == resource_id)
            .options(
                selectinload(ResourceLink.resource).selectinload(Resource.project),
                selectinload(ResourceLink.counterparty),
                selectinload(ResourceLink.target_resource),
            )
        )
    ).scalars().all()
    return [_link_out(l) for l in links]


@router.post("/resources/{resource_id}/links", response_model=ResourceLinkOut)
async def create_resource_link(
    resource_id: str,
    payload: ResourceLinkIn,
    user: User = Depends(require_roles("admin", "manager")),
    db: AsyncSession = Depends(get_db),
) -> ResourceLinkOut:
    res = await db.get(Resource, resource_id)
    if not res or res.deleted_at:
        raise HTTPException(status_code=404, detail="Not found")
    if payload.counterparty_id:
        cp = await db.get(Counterparty, payload.counterparty_id)
        if not cp or cp.deleted_at:
            raise HTTPException(status_code=400, detail="Counterparty not found")
    if payload.target_resource_id:
        target = await db.get(Resource, payload.target_resource_id)
        if not target or target.deleted_at:
            raise HTTPException(status_code=400, detail="Target resource not found")
    existing_stmt = select(ResourceLink).where(
        ResourceLink.resource_id == resource_id,
        ResourceLink.role == payload.role,
    )
    if payload.counterparty_id:
        existing_stmt = existing_stmt.where(ResourceLink.counterparty_id == payload.counterparty_id)
    else:
        existing_stmt = existing_stmt.where(ResourceLink.counterparty_id.is_(None))
    if payload.target_resource_id:
        existing_stmt = existing_stmt.where(ResourceLink.target_resource_id == payload.target_resource_id)
    else:
        existing_stmt = existing_stmt.where(ResourceLink.target_resource_id.is_(None))
    existing = (await db.execute(existing_stmt)).scalar_one_or_none()
    if existing:
        if existing.deleted_at is None:
            raise HTTPException(status_code=409, detail="Link already exists")
        existing.deleted_at = None
        link = existing
    else:
        link = ResourceLink(
            resource_id=resource_id,
            role=payload.role,
            counterparty_id=payload.counterparty_id,
            target_resource_id=payload.target_resource_id,
        )
        db.add(link)
    await db.flush()
    await audit_svc.record(
        db,
        action="create",
        actor=user,
        entity_type="resource_link",
        entity_id=link.id,
        meta={
            "resource_id": resource_id,
            "role": link.role,
            "counterparty_id": link.counterparty_id,
            "target_resource_id": link.target_resource_id,
        },
    )
    await db.commit()
    link = (
        await db.execute(
            select(ResourceLink)
            .where(ResourceLink.id == link.id)
            .options(
                selectinload(ResourceLink.resource).selectinload(Resource.project),
                selectinload(ResourceLink.counterparty),
                selectinload(ResourceLink.target_resource),
            )
        )
    ).scalar_one()
    return _link_out(link)


@router.delete("/links/{link_id}")
async def delete_link(
    link_id: str,
    user: User = Depends(require_roles("admin", "manager")),
    db: AsyncSession = Depends(get_db),
) -> dict:
    row = await db.get(ResourceLink, link_id)
    if not row or row.deleted_at:
        raise HTTPException(status_code=404, detail="Not found")
    row.deleted_at = datetime.now(UTC)
    await audit_svc.record(
        db,
        action="delete",
        actor=user,
        entity_type="resource_link",
        entity_id=row.id,
        meta={"resource_id": row.resource_id, "role": row.role},
    )
    await db.commit()
    return {"ok": True}


# —— Accesses ——


@router.get("/resources/{resource_id}/accesses", response_model=list[AccessOut])
async def list_accesses(
    resource_id: str,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> list[AccessOut]:
    stmt = (
        select(Access)
        .where(Access.resource_id == resource_id, Access.deleted_at.is_(None))
        .order_by(Access.label)
    )
    rows = (await db.execute(stmt)).scalars().all()
    show_creds = can_see_secrets(user)
    # Never inline secrets in list — only via GET /accesses/{id}/secret
    return [_access_out(r, reveal=False, show_credentials=show_creds) for r in rows]


@router.post("/accesses", response_model=AccessOut)
async def create_access(
    payload: AccessIn,
    request: Request,
    user: User = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> AccessOut:
    row = Access(
        resource_id=payload.resource_id,
        label=payload.label,
        login=payload.login,
        secret_encrypted=encrypt_secret(payload.secret) if payload.secret else "",
        url=payload.url,
        instructions=payload.instructions,
    )
    db.add(row)
    await db.flush()
    await audit_svc.record(
        db,
        action="create",
        actor=user,
        entity_type="access",
        entity_id=row.id,
        meta={
            "resource_id": row.resource_id,
            "label": row.label,
            "has_secret": bool(payload.secret),
        },
        request=request,
    )
    await db.commit()
    await db.refresh(row)
    return _access_out(row, reveal=False, show_credentials=True)


@router.get("/accesses/{item_id}/secret", response_model=AccessSecretOut)
async def reveal_secret(
    item_id: str,
    request: Request,
    user: User = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> AccessSecretOut:
    row = await db.get(Access, item_id)
    if not row or row.deleted_at:
        raise HTTPException(status_code=404, detail="Not found")
    await audit_svc.record(
        db,
        action="reveal",
        actor=user,
        entity_type="access",
        entity_id=row.id,
        meta={"resource_id": row.resource_id, "label": row.label, "has_secret": bool(row.secret_encrypted)},
        request=request,
    )
    await db.commit()
    if not row.secret_encrypted:
        return AccessSecretOut(secret="")
    return AccessSecretOut(secret=decrypt_secret(row.secret_encrypted))


@router.patch("/accesses/{item_id}", response_model=AccessOut)
async def update_access(
    item_id: str,
    payload: AccessUpdateIn,
    request: Request,
    user: User = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> AccessOut:
    row = await db.get(Access, item_id)
    if not row or row.deleted_at:
        raise HTTPException(status_code=404, detail="Not found")
    row.label = payload.label
    row.login = payload.login
    row.url = payload.url
    row.instructions = payload.instructions
    secret_changed = payload.secret is not None
    if secret_changed:
        row.secret_encrypted = encrypt_secret(payload.secret) if payload.secret else ""
    await audit_svc.record(
        db,
        action="update",
        actor=user,
        entity_type="access",
        entity_id=row.id,
        meta={
            "resource_id": row.resource_id,
            "label": row.label,
            "secret_changed": secret_changed,
        },
        request=request,
    )
    await db.commit()
    await db.refresh(row)
    return _access_out(row, reveal=False, show_credentials=True)


@router.delete("/accesses/{item_id}")
async def delete_access(
    item_id: str,
    request: Request,
    user: User = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> dict:
    row = await db.get(Access, item_id)
    if not row or row.deleted_at:
        raise HTTPException(status_code=404, detail="Not found")
    row.deleted_at = datetime.now(UTC)
    await audit_svc.record(
        db,
        action="delete",
        actor=user,
        entity_type="access",
        entity_id=row.id,
        meta={"resource_id": row.resource_id, "label": row.label},
        request=request,
    )
    await db.commit()
    return {"ok": True}


# —— Integrations (WCB live) ——


@router.get("/integrations/regru/domains")
async def regru_domains(
    user: User = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    snap = await _get_snapshot(db, "regru")
    if snap and snap.payload and not snap.error:
        return {
            "cached": True,
            "fetched_at": snap.fetched_at.isoformat() if snap.fetched_at else None,
            "error": snap.error,
            **(snap.payload or {}),
        }
    try:
        payload = regru_svc.fetch_domains()
        snap = await _upsert_snapshot(db, "regru", payload=payload, error="")
        await integration_alerts.emit_from_provider(db, "regru", payload)
        await db.commit()
        return {
            "cached": False,
            "fetched_at": snap.fetched_at.isoformat() if snap.fetched_at else None,
            "error": "",
            **payload,
        }
    except Exception as exc:
        await _upsert_snapshot(db, "regru", payload=(snap.payload if snap else {}), error=str(exc))
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@router.get("/integrations/beget/inventory")
async def beget_inventory(
    user: User = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    snap = await _get_snapshot(db, "beget")
    if snap and snap.payload and not snap.error:
        return {
            "cached": True,
            "fetched_at": snap.fetched_at.isoformat() if snap.fetched_at else None,
            "error": snap.error,
            **(snap.payload or {}),
        }
    try:
        payload = beget_svc.fetch_inventory()
        snap = await _upsert_snapshot(db, "beget", payload=payload, error="")
        await integration_alerts.emit_from_provider(db, "beget", payload)
        await db.commit()
        return {
            "cached": False,
            "fetched_at": snap.fetched_at.isoformat() if snap.fetched_at else None,
            "error": "",
            **payload,
        }
    except Exception as exc:
        await _upsert_snapshot(db, "beget", payload=(snap.payload if snap else {}), error=str(exc))
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@router.get("/integrations/wazzup/channels")
async def wazzup_channels(
    user: User = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    snap = await _get_snapshot(db, "wazzup")
    if snap and snap.payload and not snap.error:
        return {
            "cached": True,
            "fetched_at": snap.fetched_at.isoformat() if snap.fetched_at else None,
            "error": snap.error,
            **(snap.payload or {}),
        }
    try:
        payload = wazzup_svc.fetch_channels()
        snap = await _upsert_snapshot(db, "wazzup", payload=payload, error="")
        return {
            "cached": False,
            "fetched_at": snap.fetched_at.isoformat() if snap.fetched_at else None,
            "error": "",
            **payload,
        }
    except Exception as exc:
        await _upsert_snapshot(db, "wazzup", payload=(snap.payload if snap else {}), error=str(exc))
        raise HTTPException(status_code=502, detail=str(exc)) from exc


def _fetch_provider_payload(provider: str) -> dict[str, Any]:
    if provider == "regru":
        return regru_svc.fetch_domains()
    if provider == "beget":
        return beget_svc.fetch_inventory()
    if provider == "wazzup":
        return wazzup_svc.fetch_channels()
    raise ValueError(provider)


@router.post("/integrations/{provider}/refresh", response_model=IntegrationSnapshotOut)
async def refresh_integration(
    provider: str,
    user: User = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> IntegrationSnapshotOut:
    if provider not in LIVE_PROVIDERS:
        raise HTTPException(status_code=404, detail="Unknown provider")
    try:
        payload = _fetch_provider_payload(provider)
        snap = await _upsert_snapshot(db, provider, payload=payload, error="")
        if provider in ("beget", "regru"):
            await integration_alerts.emit_from_provider(db, provider, payload)
        await audit_svc.record(
            db,
            action="refresh",
            actor=user,
            entity_type="integration",
            entity_id=provider,
            meta={"ok": True},
        )
        await db.commit()
    except Exception as exc:
        snap = await _upsert_snapshot(db, provider, payload={}, error=str(exc))
        await audit_svc.record(
            db,
            action="refresh",
            actor=user,
            entity_type="integration",
            entity_id=provider,
            meta={"ok": False, "error": str(exc)[:500]},
        )
        await db.commit()
    return IntegrationSnapshotOut.model_validate(snap)


@router.get("/integrations/{provider}/snapshot", response_model=IntegrationSnapshotOut)
async def get_integration_snapshot(
    provider: str,
    user: User = Depends(require_roles("admin")),
    db: AsyncSession = Depends(get_db),
) -> IntegrationSnapshotOut:
    if provider not in LIVE_PROVIDERS:
        raise HTTPException(status_code=404, detail="Unknown provider")
    snap = await _get_snapshot(db, provider)
    if not snap:
        return IntegrationSnapshotOut(provider=provider, payload={}, error="")
    return IntegrationSnapshotOut.model_validate(snap)
