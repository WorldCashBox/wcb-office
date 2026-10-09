"""Identity lifecycle helpers (Slice 6): tokens, signup, reset, invites, org switch."""

from __future__ import annotations

from app.services.identity import mail as identity_mail
from app.services.identity.invitations import (
    accept_invitation,
    create_invitation,
    list_invitations,
    revoke_invitation,
)
from app.services.identity.offering import ensure_default_signup_offering
from app.services.identity.orgs import (
    create_organization_for_user,
    list_user_organizations,
    switch_organization,
)
from app.services.identity.password_reset import forgot_password, reset_password
from app.services.identity.signup import (
    EMAIL_NOT_VERIFIED,
    SIGNUP_EXPIRED,
    create_signup_request,
    pending_signup_login_block,
    resend_verification,
    verify_signup,
)
from app.services.identity.tokens import hash_token, new_raw_token

__all__ = [
    "EMAIL_NOT_VERIFIED",
    "SIGNUP_EXPIRED",
    "accept_invitation",
    "create_invitation",
    "create_organization_for_user",
    "create_signup_request",
    "ensure_default_signup_offering",
    "forgot_password",
    "hash_token",
    "identity_mail",
    "list_invitations",
    "list_user_organizations",
    "new_raw_token",
    "pending_signup_login_block",
    "resend_verification",
    "reset_password",
    "revoke_invitation",
    "switch_organization",
    "verify_signup",
]
