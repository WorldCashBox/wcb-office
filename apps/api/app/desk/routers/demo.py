from fastapi import APIRouter, Depends
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.desk.db import get_db
from app.desk.deps import AuthContext, get_current_auth
from app.desk.models import Agent, Conversation
from app.desk.schemas import ConversationOut
from app.desk.services.agent_runtime import ingest_user_message

router = APIRouter(prefix="/desk/conversations", tags=["conversations"])


@router.post("/demo", response_model=ConversationOut)
async def create_demo_conversation(
    auth: AuthContext = Depends(get_current_auth),
    db: AsyncSession = Depends(get_db),
) -> ConversationOut:
    agent = (
        await db.execute(
            select(Agent).where(Agent.org_id == auth.org.id, Agent.is_active.is_(True))
        )
    ).scalars().first()
    conv = Conversation(
        org_id=auth.org.id,
        agent_id=agent.id if agent else None,
        channel_kind="web",
        contact_name="Демо-клиент",
        contact_phone="+7 900 000-00-00",
        external_thread_id=f"demo:{auth.org.id}",
    )
    db.add(conv)
    await db.commit()
    await db.refresh(conv)
    await ingest_user_message(
        db,
        conversation=conv,
        content="Здравствуйте! Нужна онлайн-касса для небольшого магазина во Владивостоке.",
        run_agent=True,
        wait_for_agent=False,
    )
    await db.refresh(conv)
    return ConversationOut(
        id=conv.id,
        channel_kind=conv.channel_kind,
        contact_name=conv.contact_name,
        contact_phone=conv.contact_phone,
        contact_email=conv.contact_email,
        agent_id=conv.agent_id,
        agent_name=agent.name if agent else None,
        lead_id=conv.lead_id,
        agent_paused=conv.agent_paused,
        human_takeover=conv.human_takeover,
        updated_at=conv.updated_at,
        last_message=None,
    )