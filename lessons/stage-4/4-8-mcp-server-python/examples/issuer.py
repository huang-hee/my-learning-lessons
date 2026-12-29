"""演示用的授权服务器：手里有私钥，负责签发令牌。真实项目里它是单独的登录系统。"""

import time

import jwt
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec

ISSUER = "https://login.example.com"


# region issuer
class Issuer:
    def __init__(self) -> None:
        self.key = ec.generate_private_key(ec.SECP256R1())
        self.public_key = (
            self.key.public_key()
            .public_bytes(
                serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo
            )
            .decode()
        )

    def issue(self, user: str, resource: str, **changed: object) -> str:
        """changed 换掉默认的内容，值是 None 的那一项不写进令牌。"""
        claims = {
            "iss": ISSUER,
            "aud": resource,
            "sub": user,
            "client_id": "travel-assistant",
            "scope": "reports:read",
            "exp": int(time.time()) + 300,
            **changed,
        }
        present = {name: value for name, value in claims.items() if value is not None}
        return jwt.encode(present, self.key, algorithm="ES256")


# endregion issuer
