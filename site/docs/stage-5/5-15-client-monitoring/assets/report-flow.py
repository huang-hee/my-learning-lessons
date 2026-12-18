"""用 diagram-kit 导出客户端采集与本机接收的教学配图。"""

from pathlib import Path

from drawio_kit import Diagram, TOKENS

TOKENS.update(node_size=22, sub_size=17, edge_label_size=17)
name = Path(__file__).with_suffix("")
diagram = Diagram("一次匿名上报怎么确认", "浏览器先控制内容和数量，接收端再校验并按编号去重", scheme="macaron")

sources = diagram.box(40, 125, 230, 86, "工作台与浏览器", "日志 / 行为 / 异常 / 性能", role="lav")
project = diagram.box(340, 125, 230, 86, "字段白名单", "丢弃正文和错误详情", role="lav")
pending = diagram.box(640, 125, 230, 86, "内存队列", "待确认总数最多 40 条", role="key")
batch = diagram.box(640, 320, 230, 86, "在途批次", "最多 8 条，保留原编号", role="key")
receiver = diagram.box(340, 320, 230, 86, "本机接收端", "校验字段，按编号去重", role="ok")
done = diagram.box(40, 320, 230, 86, "收到成功响应", "客户端移除该批", role="ok")

diagram.edge(sources, project, src="R", dst="L")
diagram.edge(project, pending, src="R", dst="L")
diagram.edge(pending, batch, "取队首", src="B", dst="T")
diagram.edge(batch, receiver, "POST", src="LT", dst="RT")
diagram.edge(receiver, done, "2xx", src="L", dst="R")
diagram.edge(receiver, batch, "503：退避", src="B", dst="B", points=[(455, 485), (755, 485)])
diagram.panel(40, 545, 830, "失败的批次怎么收尾", [
    "网络错误、429 或 5xx 最多再送两次，重试期间新事件继续排队。",
    "其余非成功响应直接丢弃。销毁时停止监听、定时和当前请求。",
])

diagram.save(str(name) + ".drawio")
diagram.export(str(name) + ".drawio", str(name) + ".png", scale=diagram.scale_for(4000))
