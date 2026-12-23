import logging
import logging.config
import sys

sys.stderr = sys.stdout  # 让两种输出按先后顺序显示

# region unconfigured
early = logging.getLogger("shop.early")
early.info("没有配置时的 INFO")
early.warning("没有配置时的 WARNING")
# endregion unconfigured


# region basic-twice
logging.basicConfig(level=logging.INFO, format="第一次：%(message)s")
logging.basicConfig(level=logging.DEBUG, format="第二次：%(message)s")
early.info("用的是哪次的格式")
early.debug("DEBUG 出不来")
# endregion basic-twice


# region disabled
config = {
    "version": 1,
    "formatters": {"plain": {"format": "%(name)s %(message)s"}},
    "handlers": {"out": {"class": "logging.StreamHandler", "formatter": "plain"}},
    "root": {"level": "INFO", "handlers": ["out"]},
}
logging.config.dictConfig(config)
early.error("配置之前创建的日志器")
logging.getLogger("shop.late").error("配置之后创建的日志器")
print("early.disabled =", early.disabled)

logging.config.dictConfig({**config, "disable_existing_loggers": False})
early.error("改成 False 之后")
# endregion disabled


# region extra
try:
    early.info("创建订单", extra={"name": "周报"})
except KeyError as error:
    print("KeyError:", error)
# endregion extra
