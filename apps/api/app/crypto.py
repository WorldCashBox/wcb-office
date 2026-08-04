from cryptography.fernet import Fernet, InvalidToken

from app.config import settings


def _fernet() -> Fernet | None:
    if not settings.encryption_key:
        return None
    return Fernet(settings.encryption_key.encode())


def encrypt_secret(value: str) -> str:
    f = _fernet()
    if f is None:
        if settings.is_production:
            raise RuntimeError("ENCRYPTION_KEY is required to store secrets")
        return value
    return f.encrypt(value.encode()).decode()


def decrypt_secret(value: str) -> str:
    f = _fernet()
    if f is None:
        if settings.is_production:
            raise RuntimeError("ENCRYPTION_KEY is required to read secrets")
        return value
    try:
        return f.decrypt(value.encode()).decode()
    except InvalidToken:
        return value
