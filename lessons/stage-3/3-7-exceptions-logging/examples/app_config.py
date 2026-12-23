# region config
import logging
import logging.config

import httpx

LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "formatters": {
        "plain": {"format": "%(levelname)s %(name)s | %(message)s"},
    },
    "handlers": {
        "stdout": {
            "class": "logging.StreamHandler",
            "stream": "ext://sys.stdout",
            "formatter": "plain",
        },
    },
    # 所有日志器最后都传到根，处理器只装在这里
    "root": {"level": "INFO", "handlers": ["stdout"]},
    # 只调级别，不另装处理器
    "loggers": {
        "httpx": {"level": "WARNING"},
        "httpcore": {"level": "WARNING"},
    },
}
# endregion config


# region compare
logger = logging.getLogger("agent.search")
client = httpx.Client(transport=httpx.MockTransport(lambda request: httpx.Response(200)))


def search() -> None:
    client.get("https://api.example.com/search", params={"q": "天气", "key": "demo-key"})
    logger.info("搜索完成")


logging.basicConfig(level=logging.INFO, format="%(levelname)s %(name)s | %(message)s")
print("— 只写 basicConfig(level=INFO)", flush=True)
search()

logging.config.dictConfig(LOGGING)
print("— 换成 LOGGING", flush=True)
search()
# endregion compare
