from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT_DIR = Path(__file__).resolve().parents[3]

_INSECURE_JWT = "change-me-office-jwt-shared-with-hub-tasks"
_INSECURE_SECRETS = frozenset({"", "change-me", "change-me-dev", _INSECURE_JWT})


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(ROOT_DIR / ".env", ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_env: str = "development"
    secret_key: str = "change-me"
    office_jwt_secret: str = "change-me-office-jwt-shared-with-hub-tasks"
    encryption_key: str = ""

    database_url: str = "postgresql+asyncpg://office:office@localhost:5433/wcb_office"

    cookie_domain: str = ""
    cookie_secure: bool = False
    public_url: str = "http://localhost:3010"
    access_token_expire_minutes: int = 60
    refresh_token_expire_days: int = 7

    seed_admin_email: str = "admin@worldcashbox.ru"
    seed_admin_password: str = "changeme"

    tenant_modules_path: str = "tenants/wcb/modules.yaml"
    cors_origins: str = "http://localhost:3010"

    # WCB integrations for tech-map live inventory (paths only; secrets stay on disk)
    regru_credentials_path: str = ""
    regru_profile: str = "wcb"
    beget_credentials_path: str = ""
    wazzup_credentials_path: str = ""
    wazzup_profile: str = "wcb"
    yandex_oauth_token: str = ""

    # Email mailings (SMTP v1; Unisender later via MAIL_PROVIDER)
    mail_provider: str = "smtp"
    mail_smtp_host: str = ""
    mail_smtp_port: int = 465
    mail_smtp_user: str = ""
    mail_smtp_password: str = ""
    mail_from_email: str = ""
    mail_from_name: str = "WorldCashBox"
    mailru_credentials_path: str = ""
    mailru_profile: str = "personal"
    mail_send_delay_sec: float = 2.5

    # Central file blobs (KB attachments). Prod: durable path outside git tree.
    files_upload_dir: str = str(ROOT_DIR / "data" / "uploads")

    # Daily finance day-log cron (GHA → POST /finance/cron/day-log)
    finance_cron_secret: str = ""

    # Tasks service -> Office chat events (HMAC-signed POST /messages/events)
    tasks_events_secret: str = ""

    # Notify service (private, loopback): forwards notifications for Telegram / agents
    notify_url: str = ""
    notify_producer_secret: str = ""
    # Serve the bell (list, unread count, read marks) from Notify instead of Office tables.
    notify_inbox: bool = False

    # Identity lifecycle cron (GHA → POST /auth/cron/lifecycle)
    auth_cron_secret: str = ""

    # Sales demo instance (office.demo.worldcashbox.ru): banner + trimmed tenant
    demo_mode: bool = False

    # Slice 3: compare membership-derived TenantContext vs User.* (log only)
    auth_dual_read: bool = False

    # Slice 4: opaque refresh + server sessions table (access JWT stays HS256)
    auth_server_sessions: bool = False
    # When true with auth_server_sessions: access JWT must present sid bound to an
    # active Session row (logout/org-switch revoke before exp). Default off so this
    # lane does not flip production; integrator enables after Hub consumers ready.
    auth_enforce_access_session: bool = False
    # Migration grace for access JWTs issued without sid while sessions were on.
    # When enforce is on and this is true, sid-less access is accepted until expiry.
    # Integrator sets false after rollout window so only sid-bound access remains.
    auth_allow_sidless_access: bool = True
    # Exact Origins (scheme+host+port) allowed for credentialed refresh/logout from Hub.
    # Example: https://hub.worldcashbox.ru,http://localhost:5173
    # Never wildcards / *.worldcashbox.ru. Login/signup/switch-org ignore this list.
    cookie_csrf_extra_origins: str = ""
    # PEM PKCS8 private key for future RS256; JWKS publishes the public half. Not used to sign yet.
    office_jwt_private_key: str = ""

    # Slice 6: public signup/verify (default off until Slice 8)
    auth_signup_enabled: bool = False

    @property
    def is_production(self) -> bool:
        return self.app_env.lower() in ("production", "prod")

    @property
    def issuer(self) -> str:
        return self.public_url.rstrip("/")

    @property
    def audiences(self) -> list[str]:
        return ["office", "hub", "tasks", "sites", "chat"]

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def cookie_csrf_extra_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cookie_csrf_extra_origins.split(",") if o.strip()]

    def validate_production_security(self) -> None:
        if not self.is_production:
            return
        errors: list[str] = []
        if self.office_jwt_secret in _INSECURE_SECRETS or self.office_jwt_secret.startswith("change-me"):
            errors.append("OFFICE_JWT_SECRET must be a strong unique secret")
        if self.secret_key in _INSECURE_SECRETS or self.secret_key.startswith("change-me"):
            errors.append("SECRET_KEY must be a strong unique secret")
        if not self.encryption_key.strip():
            errors.append("ENCRYPTION_KEY is required (Fernet key)")
        if not self.cookie_secure:
            errors.append("COOKIE_SECURE must be true")
        if not self.cors_origin_list:
            errors.append("CORS_ORIGINS must list allowed origins")
        if errors:
            raise RuntimeError("Insecure production config: " + "; ".join(errors))


settings = Settings()
