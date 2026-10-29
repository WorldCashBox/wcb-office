"""Provision the requested MSA analytics roles; never sends mail or prints secrets."""
import argparse
import asyncio
import sys
from pathlib import Path
from secrets import token_urlsafe

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "apps" / "api"))
from sqlalchemy import select
from app.database import SessionLocal
from app.models import Capability, Organization, OrganizationMembership, User
from app.security import hash_password
from app.services.audit import record
from app.services.entitlements.materialize import put_override, dual_write_user_modules


async def run():
    async with SessionLocal() as db:
        org = (await db.execute(select(Organization).where(Organization.slug == "msa-auto", Organization.status == "active"))).scalar_one()
        actor = (await db.execute(select(User).where(User.email == "laumetsdima@mail.ru", User.deleted_at.is_(None)))).scalar_one()
        anastasia = (await db.execute(select(User).where(User.email == "anastasia202545@yandex.ru", User.deleted_at.is_(None)))).scalar_one()
        member = (await db.execute(select(OrganizationMembership).where(OrganizationMembership.organization_id == org.id, OrganizationMembership.user_id == anastasia.id, OrganizationMembership.status == "active"))).scalar_one()
        member.role = "admin"
        if anastasia.org_id == org.slug:
            anastasia.role = "admin"
        user = (await db.execute(select(User).where(User.email == "biryukovvo@msa-auto.pro"))).scalar_one_or_none()
        if user is None:
            user = User(email="biryukovvo@msa-auto.pro", first_name="Вячеслав", name="Вячеслав", last_name="", middle_name="", phone="", org_id=org.slug, role="admin", modules=[], password_hash=hash_password(token_urlsafe(48)))
            db.add(user)
            await db.flush()
        elif user.deleted_at is not None:
            raise RuntimeError("Existing deleted user requires review")
        owner = (await db.execute(select(OrganizationMembership).where(OrganizationMembership.organization_id == org.id, OrganizationMembership.user_id == user.id, OrganizationMembership.status == "active"))).scalar_one_or_none()
        if owner is None:
            owner = OrganizationMembership(organization_id=org.id, user_id=user.id, role="owner", status="active")
            db.add(owner)
        else:
            owner.role = "owner"
        if user.org_id == org.slug:
            user.role = "admin"
        if await db.get(Capability, "sbis-msa") is None:
            db.add(Capability(key="sbis-msa", kind="module", title="Аналитика СБИС", description="Аналитика продаж МСА Авто", meta={}))
        await db.flush()
        await put_override(db, org.id, "sbis-msa", value_json={"enabled": True})
        await dual_write_user_modules(db, org)
        await record(db, action="sbis_msa_provision", actor=actor, entity_type="organization", entity_id=org.id, meta={"module": "sbis-msa", "owner_user_id": user.id, "admin_user_id": anastasia.id})
        await db.commit()
        print("MSA analytics enabled; owner and admin configured; no mail sent.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--apply", action="store_true", required=True)
    parser.parse_args()
    asyncio.run(run())
