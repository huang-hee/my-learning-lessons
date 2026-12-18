"""配图：一条 LogRecord 怎样流经 logger 和 handler。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=18, sub_size=16, edge_size=15)

d = Diagram(
    "一条日志经过哪些对象", "从 logger.info 到流输出，还可能交给祖先的处理器", scheme="macaron"
)

source = d.box(60, 130, 280, 60, "logger.info(…)", shape="pill", role="slate")
logger = d.box(60, 230, 280, 70, "Logger · 日志器", "通过级别检查，生成 LogRecord", role="lav")
handler = d.box(60, 350, 280, 70, "Handler · 处理器", "检查自己的输出级别", role="peach")
filter_ = d.box(60, 470, 280, 70, "Filter · 过滤器", "允许通过并补上 request_id", role="mint")
formatter = d.box(60, 590, 280, 70, "Formatter · 格式器", "把字段序列化为 JSON 文本", role="mint")
stream = d.box(60, 710, 280, 60, "写出一行 JSON", shape="pill", role="key")
ancestor = d.box(430, 230, 280, 70, "祖先的 Handler", "也可能写出同一条记录", role="peach")

for current, successor in zip(
    [source, logger, handler, filter_, formatter],
    [logger, handler, filter_, formatter, stream],
    strict=True,
):
    d.edge(current, successor, src="B", dst="T")

d.edge(logger, ancestor, src="R", dst="L", label="传播开启")
d.panel(
    430,
    350,
    280,
    "为什么会打印两遍",
    [
        "本地和祖先的处理器都接收了记录。",
        "传播到祖先时直接交给处理器，",
        "无需通过祖先日志器的级别检查。",
    ],
)
d.legend(60, 820, [("lav", "接收调用"), ("peach", "决定去向"), ("mint", "补充与格式化")])
d.footer(60, 860, "读图：向下是当前处理器写出日志的过程，向右是向祖先处理器传播。", w=660)

name = Path(__file__).with_suffix("")
d.save(str(name.with_suffix(".drawio")))
d.export(str(name.with_suffix(".drawio")), str(name.with_suffix(".png")), scale=d.scale_for(4000))
