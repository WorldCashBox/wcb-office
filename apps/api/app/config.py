from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

ROOT_DIR = Path(__file__).resolve().parents[3]


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(ROOT_DIR / ".env", ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_env: str = "development"
    secret_key: str = "change-me"
    office_jwt_secret: str = "change-me-office-jwt-shared-with-hub-kanban"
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

    @property
    def issuer(self) -> str:
        return self.public_url.rstrip("/")

    @property
    def audiences(self) -> list[str]:
        return ["office", "hub", "kanban"]

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


settings = Settings()
