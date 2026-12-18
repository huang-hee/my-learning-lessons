import os
import re
from collections.abc import Mapping
from dataclasses import dataclass
from urllib.parse import urlsplit


# region 配置
@dataclass(frozen=True, slots=True)
class LlmConfig:
    base_url: str
    api_key: str
    model: str
    timeout_ms: int


@dataclass(frozen=True, slots=True)
class Config:
    host: str
    port: int
    api_keys: tuple[str, ...]
    db_path: str
    heartbeat_ms: int
    tool_timeout_ms: int
    cors_origins: tuple[str, ...]
    llm: LlmConfig


class ConfigError(Exception):
    """配置缺失或格式不对。启动时报出来，而不是带着错误的配置运行。"""


def load_config(env: Mapping[str, str] = os.environ) -> Config:
    """所有配置都来自环境变量；env 可以换成普通字典，测试时不用改真实的环境变量。"""
    api_keys = split_list(env.get("API_KEYS"))
    if not api_keys:
        raise ConfigError("缺少 API_KEYS：用逗号分隔的密钥列表，如 API_KEYS=dev-key-1,dev-key-2")
    # 请求头里方案名和密钥之间用空格分开，密钥本身带空白就永远匹配不上，不如启动时说清楚
    if any(re.search(r"\s", key) for key in api_keys):
        raise ConfigError("API_KEYS 里的密钥不能包含空白字符")

    return Config(
        # 默认只监听本机，不把带密钥的服务暴露到局域网；在容器里运行时设为 0.0.0.0
        host=env.get("HOST") or "127.0.0.1",
        # 0 表示由系统分配空闲端口
        port=read_integer(env, "PORT", 4020, 0, 65_535),
        api_keys=api_keys,
        db_path=env.get("DB_PATH") or "./data/agent-core.db",
        heartbeat_ms=read_milliseconds(env, "HEARTBEAT_MS", 15_000),
        tool_timeout_ms=read_milliseconds(env, "TOOL_TIMEOUT_MS", 10_000),
        cors_origins=split_list(env.get("CORS_ORIGINS")),
        llm=LlmConfig(
            base_url=read_base_url(env.get("LLM_BASE_URL") or "http://127.0.0.1:4010/v1"),
            api_key=env.get("LLM_API_KEY", ""),
            model=env.get("LLM_MODEL") or "mock",
            timeout_ms=read_milliseconds(env, "LLM_TIMEOUT_MS", 30_000),
        ),
    )


# endregion 配置


def split_list(value: str | None) -> tuple[str, ...]:
    """逗号分隔的列表：每项去掉首尾空白、忽略空项，`a, b,` 和 `a,b` 是一样的。"""
    return tuple(item.strip() for item in (value or "").split(",") if item.strip())


MAX_MILLISECONDS = 2**31 - 1
"""约 24.8 天。Python 的定时没有这个限制，取它是为了和其他三个实现接受同样的范围。"""


def read_milliseconds(env: Mapping[str, str], name: str, fallback: int) -> int:
    """心跳间隔和两个超时：必须是正整数，配错时启动就失败。

    0 没有意义：心跳会不停地写，超时会让每次请求立即超时。
    """
    return read_integer(env, name, fallback, 1, MAX_MILLISECONDS)


def read_integer(env: Mapping[str, str], name: str, fallback: int, low: int, high: int) -> int:
    """只接受十进制数字。

    不直接用 int(raw) 判断格式：它也接受 " 12 "、"+12"、"1_000"，以及 "١٢" 这类其他文字的数字，
    和 JavaScript 的 Number() 一样宽松，配错了也看不出来。
    """
    raw = env.get(name, "")
    if raw == "":
        return fallback
    value = int(raw) if re.fullmatch(r"[0-9]{1,10}", raw) else None
    if value is None or not low <= value <= high:
        raise ConfigError(f"{name} 必须是 {low}～{high} 之间的整数，实际为「{raw}」")
    return value


def read_base_url(raw: str) -> str:
    """地址写错时启动就失败；等到第一次请求模型才发现，任务只会得到一个看不出原因的 llm_error。"""
    parts = urlsplit(raw)
    if parts.scheme not in ("http", "https") or not parts.netloc:
        raise ConfigError(f"LLM_BASE_URL 必须是 http:// 或 https:// 开头的地址，实际为「{raw}」")
    return raw.rstrip("/")
