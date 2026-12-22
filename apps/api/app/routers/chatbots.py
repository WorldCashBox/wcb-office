from uuid import UUID
from fastapi import APIRouter, Depends, HTTPException, Query, Response
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select, func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm.exc import StaleDataError
from app.database import get_db
from app.tenant_gates import modules_for_org
from app.dependencies import require_modules, require_org_slug
from app.services.bot_engine import (
    Selection,
    recommend,
    Policy,
    Question,
    resolve,
    default_policy,
)
from app.models import (
    BotPolicy,
    AuditEvent,
    BotProfile,
    BotTurn as T,
    Inquiry,
    PlatformSite as S,
)
from app.routers.requests import machine
from app.routers.workspaces import current_workspace


def private(response: Response):
    response.headers["Cache-Control"] = "private, no-store"


router = APIRouter(
    prefix="/chatbots", tags=["chatbots"], dependencies=[Depends(private)]
)


async def admin(user=Depends(require_modules("sites")), db=Depends(get_db)):
    require_org_slug(user)
    policy = await current_workspace(db, user)
    if user.role != "admin" or (policy.roles and not policy.allows("sites", "write")):
        raise HTTPException(403, "Site administrator required")
    return user


def active(org):
    return select(S).where(S.org_id == org, S.active.is_(True))


async def owner(site_key: str, user=Depends(admin), db=Depends(get_db)):
    if not await db.scalar(active(user.org_id).where(S.site_key == site_key)):
        raise HTTPException(404, "Unknown site")
    return user


class Profile(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    name: str = Field(min_length=1, max_length=80)
    welcome: str = Field(min_length=1, max_length=1000)
    history_enabled: bool
    version: int = Field(ge=0)


class Turn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    external_id: UUID
    conversationId: UUID
    message: str = Field(min_length=1, max_length=500)
    answer: str = Field(min_length=1, max_length=20000)


def profile(row):
    return (
        Profile.model_validate(row, from_attributes=True)
        if row
        else dict(name="", welcome="", version=0, history_enabled=False)
    )


@router.get("")
async def sites(user=Depends(admin), db=Depends(get_db)):
    return [
        {"key": s.site_key, "name": s.name, "origin": (s.origins or {}).get("production")}
        for s in await db.scalars(active(user.org_id).order_by(S.name))
    ]


@router.get("/ingest/{site_key}")
async def widget(site_key: str, org=Depends(machine), db=Depends(get_db)):
    return profile(await db.get(BotProfile, (org, site_key)))


@router.post("/ingest/{site_key}")
async def record(site_key: str, body: Turn, org=Depends(machine), db=Depends(get_db)):
    row = await db.get(BotProfile, (org, site_key), with_for_update=True)
    key = (org, site_key, str(body.external_id))
    if not row or not row.history_enabled or await db.get(T, key):
        return {"created": False}
    db.add(
        T(
            org_id=org,
            site=site_key,
            external_id=key[2],
            conversation_id=str(body.conversationId),
            message=body.message,
            answer=body.answer,
        )
    )
    await db.commit()
    return {"created": True}


@router.get("/{site_key}")
async def read(site_key: str, user=Depends(owner), db=Depends(get_db)):
    return profile(await db.get(BotProfile, (user.org_id, site_key)))


@router.put("/{site_key}")
async def update(site_key: str, body: Profile, user=Depends(owner), db=Depends(get_db)):
    row = await db.get(BotProfile, (user.org_id, site_key))
    if body.version != (row.version if row else 0):
        raise HTTPException(409, "Refresh profile")
    if not row:
        row = BotProfile(org_id=user.org_id, site=site_key)
        db.add(row)
    row.name, row.welcome, row.history_enabled, row.version = (
        body.name,
        body.welcome,
        body.history_enabled,
        body.version + 1,
    )
    db.add(
        AuditEvent(
            org_id=user.org_id,
            actor_id=user.id,
            action="chatbot.configure",
            entity_type="chatbot",
            entity_id=site_key,
        )
    )
    result = profile(row)
    try:
        await db.commit()
    except (IntegrityError, StaleDataError):
        await db.rollback()
        raise HTTPException(409, "Refresh profile") from None
    return result


@router.get("/{site_key}/conversations")
async def history(
    site_key: str,
    offset: int = Query(0, ge=0),
    conversation: UUID | None = None,
    user=Depends(owner),
    db=Depends(get_db),
):
    scope = (T.org_id == user.org_id, T.site == site_key)
    latest = func.max(T.created_at)
    query = (
        select(T.conversation_id, latest)
        .where(*scope)
        .group_by(T.conversation_id)
        .order_by(latest.desc(), T.conversation_id)
    )
    if conversation:
        query = query.where(T.conversation_id == str(conversation))
    rows = (await db.execute(query.offset(offset).limit(21))).all()
    items = {
        key: dict(id=key, latest=time, turns=[], name=None, requests=[])
        for key, time in rows[:20]
    }
    if items:
        for t in await db.scalars(
            select(T)
            .where(*scope, T.conversation_id.in_(list(items)))
            .order_by(T.created_at, T.external_id)
        ):
            items[t.conversation_id]["turns"].append(
                dict(message=t.message, answer=t.answer, time=t.created_at)
            )
        policy = await current_workspace(db, user)
        if "requests" in modules_for_org(user.modules, org_id=user.org_id) and (
            not policy.roles or policy.allows("requests", "read")
        ):
            cid = Inquiry.payload["conversationId"].as_string()
            for r in await db.scalars(
                select(Inquiry)
                .where(
                    Inquiry.org_id == user.org_id,
                    Inquiry.source == "site-" + site_key,
                    cid.in_(list(items)),
                )
                .order_by(Inquiry.created_at)
            ):
                item = items[r.payload["conversationId"]]
                item["name"] = r.payload.get("name")
                item["requests"].append(dict(id=r.id, status=r.status))
    return dict(items=list(items.values()), more=len(rows) > 20)


async def policy_for(db, org, key):
    row = await db.get(BotPolicy, (org, key))
    return (
        Policy(**row.config, version=row.version) if row else default_policy(org, key)
    )


@router.get("/{site_key}/policy")
async def read_policy(site_key: str, user=Depends(owner), db=Depends(get_db)):
    return await policy_for(db, user.org_id, site_key)


@router.put("/{site_key}/policy")
async def save_policy(
    site_key: str, body: Policy, user=Depends(owner), db=Depends(get_db)
):
    if site_key == "worldcashbox" and body.mode != "faq":
        raise HTTPException(422, "Text-only widget")
    row = await db.get(BotPolicy, (user.org_id, site_key))
    if body.version != (row.version if row else 0):
        raise HTTPException(409, "Refresh policy")
    if not row:
        row = BotPolicy(org_id=user.org_id, site=site_key)
        db.add(row)
    row.config = body.model_dump(exclude={"version"})
    row.version = body.version + 1
    db.add(
        AuditEvent(
            org_id=user.org_id,
            actor_id=user.id,
            action="chatbot.policy",
            entity_type="chatbot",
            entity_id=site_key,
            meta={"version": row.version},
        )
    )
    try:
        await db.commit()
    except (IntegrityError, StaleDataError):
        await db.rollback()
        raise HTTPException(409, "Refresh policy") from None
    return body.model_copy(update={"version": body.version + 1})


@router.post("/{site_key}/preview")
async def preview(
    site_key: str, policy: Policy, question: Question, user=Depends(owner)
):
    return resolve(policy, question)


@router.post("/ingest/{site_key}/resolve")
async def decide(
    site_key: str, body: Question, org=Depends(machine), db=Depends(get_db)
):
    return resolve(await policy_for(db, org, site_key), body)


@router.get("/ingest/{site_key}/suggestions")
async def suggestions(site_key: str, org=Depends(machine), db=Depends(get_db)):
    policy = await policy_for(db, org, site_key)
    return {
        "suggestions": [
            {"id": r.id, "label": r.label}
            for r in policy.entries
            if not r.previous and not r.secondary
        ]
    }


@router.post("/ingest/{site_key}/recommend")
async def selection(
    site_key: str, body: Selection, org=Depends(machine), db=Depends(get_db)
):
    return recommend(await policy_for(db, org, site_key), body)
