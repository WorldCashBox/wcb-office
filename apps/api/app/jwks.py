"""JWKS publication for future RS256 (Slice 4). Access tokens stay HS256."""

from __future__ import annotations

import base64
import hashlib

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa

from app.config import settings


def _b64url_uint(val: int) -> str:
    length = (val.bit_length() + 7) // 8
    return base64.urlsafe_b64encode(val.to_bytes(length, "big")).rstrip(b"=").decode("ascii")


def jwks_document() -> dict:
    pem = (settings.office_jwt_private_key or "").strip()
    if not pem:
        return {"keys": []}
    try:
        key = serialization.load_pem_private_key(pem.encode("utf-8"), password=None)
    except Exception:
        return {"keys": []}
    if not isinstance(key, rsa.RSAPrivateKey):
        return {"keys": []}
    public = key.public_key()
    numbers = public.public_numbers()
    # Stable kid from public DER
    der = public.public_bytes(
        encoding=serialization.Encoding.DER,
        format=serialization.PublicFormat.SubjectPublicKeyInfo,
    )
    kid = hashlib.sha256(der).hexdigest()[:16]
    return {
        "keys": [
            {
                "kty": "RSA",
                "use": "sig",
                "alg": "RS256",
                "kid": kid,
                "n": _b64url_uint(numbers.n),
                "e": _b64url_uint(numbers.e),
            }
        ]
    }
