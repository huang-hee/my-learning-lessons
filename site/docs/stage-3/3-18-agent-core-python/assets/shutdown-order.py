"""绘制服务退出时的资源释放顺序。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=18, sub_size=15)
base = Path(__file__).with_suffix("")
diagram = Diagram(
    "收到退出信号之后",
    "先结束资源的使用方，再关掉它们依赖的资源",
    scheme="macaron",
)
stages = [
    ("停止接入", "信号回调设置退出标志，安排事件循环关闭监听", "lav"),
    ("结束订阅并等待请求收尾", "EventBus 关闭，SSE 的读取方醒来", "peach"),
    ("取消后台任务", "ActiveRuns 发出取消，限时等待清理", "mint"),
    ("关闭 HTTP 客户端与监听套接字", "退出 open_core 和监听套接字的上下文", "lav"),
    ("关闭 SQLite，释放实例锁", "下次启动先独占同一文件，再恢复任务", "peach"),
]
previous = None
for index, (title, subtitle, role) in enumerate(stages):
    current = diagram.box(52, 111 + 101 * index, 475, 70, title, subtitle, role=role)
    if previous is not None:
        diagram.edge(previous, current, src=(0.5, 1), dst=(0.5, 0))
    previous = current
diagram.footer(52, 596, "退出时保留未结束状态，等下次启动写入 server_restarted。")
diagram.save(str(base.with_suffix(".drawio")))
diagram.export(
    str(base.with_suffix(".drawio")),
    str(base.with_suffix(".png")),
    scale=diagram.scale_for(4000),
)
