from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Organization, OrganizationMembership, User
from app.services.entitlements.materialize import entitled_module_keys, modules_for_membership


async def can_access(db: AsyncSession, user: User) -> bool:
    if user.org_id != "msa-auto":
        return False
    row = (await db.execute(
        select(Organization, OrganizationMembership)
        .join(OrganizationMembership, OrganizationMembership.organization_id == Organization.id)
        .where(
            Organization.slug == "msa-auto",
            Organization.status == "active",
            OrganizationMembership.user_id == user.id,
            OrganizationMembership.status == "active",
        )
    )).one_or_none()
    if row is None:
        return False
    org, membership = row
    modules = await modules_for_membership(
        db, entitled=await entitled_module_keys(db, org.id), slug=org.slug,
        membership=membership, prev_modules=[],
    )
    return "sbis-msa" in modules
