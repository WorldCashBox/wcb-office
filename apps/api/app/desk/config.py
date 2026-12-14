"""Desk settings. Secrets come from the environment, never from this file."""

from functools import lru_cache
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

from app.config import settings as office_settings

ROOT = Path(__file__).resolve().parents[4]


class DeskSettings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=(ROOT / ".env", Path(".env")),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    llm_base_url: str = "https://api.x.ai/v1"
    llm_http_proxy: str = ""
    llm_api_key: str = ""
    xai_api_key: str = ""
    llm_model: str = "grok-4.7"
    llm_embedding_model: str = "text-embedding-3-small"
    anthropic_api_key: str = ""
    computer_model: str = "claude-sonnet-5"
    computer_backend: str = "grok"
    dadata_api_key: str = ""
    baobab_api_url: str = ""
    baobab_api_key: str = ""
    bb_url: str = "http://127.0.0.1:38886"
    docs_dir: str = ""
    # Saby JSON-RPC (история клиента). Секреты только из env / сервера, не из git.
    sbis_app_client_id: str = ""
    sbis_app_secret: str = ""
    sbis_secret_key: str = ""
    sbis_login: str = ""
    sbis_password: str = ""
    sbis_account: str = ""
    # Retail: каталог и остатки со склада точки продаж (см. retail/point/list).
    sbis_retail_point_id: str = ""
    # Если id не задан — выбрать точку по подстроке в названии (склад/магазин в вашем СБИС).
    # Подстрока в названии точки; для WCB обычно основной склад офиса.
    sbis_retail_point_name: str = "WorldCashbox"
    sbis_catalog_skip_archive: bool = True

    @property
    def effective_llm_api_key(self) -> str:
        return self.llm_api_key or self.xai_api_key

    @property
    def public_api_url(self) -> str:
        return office_settings.public_url.rstrip("/")

    @property
    def telegram_webhook_base(self) -> str:
        return office_settings.public_url.rstrip("/")


@lru_cache
def get_settings() -> DeskSettings:
    return DeskSettings()
