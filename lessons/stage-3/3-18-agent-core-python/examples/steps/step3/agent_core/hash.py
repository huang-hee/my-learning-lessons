import hashlib


def sha256(value: str) -> str:
    """十六进制的 SHA-256：保存 API Key、比较请求内容时都只用哈希，不保留原文。"""
    return hashlib.sha256(value.encode()).hexdigest()
