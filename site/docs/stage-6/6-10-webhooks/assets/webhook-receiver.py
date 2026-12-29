"""配图：接收端两段：收下事件并应答，后台处理。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os

from lesson_style import LessonDiagram, export

NAME = os.path.join(os.path.dirname(os.path.abspath(__file__)), "webhook-receiver")

d = LessonDiagram("接收端分成两段", "左边几毫秒就应答；右边在后台慢慢做，两段只通过收件表交接", scheme="macaron")
W, H = 240, 88
recv = d.box(40, 130, W, H, "POST /webhooks/来源", sub="原始字节，最多 16 KiB", role="peach")
auth = d.box(40, 270, W, H, "验签，查时间", sub="±300 秒，新旧密钥都认", role="key")
parse = d.box(40, 410, W, H, "解析，查字段", sub="parseEvent", role="lav")
store = d.box(40, 550, W, H, "写收件表", sub="accept：来源 + 事件编号", role="key")
bad1 = d.box(400, 270, 200, H, "401", sub="不可信", role="bad")
bad2 = d.box(400, 410, 200, H, "400", sub="可信，但内容不对", role="bad")
retry = d.box(400, 550, 200, H, "503", sub="没写进去，请重试", role="apricot")
ok = d.box(40, 690, W, H, "202 或 200", sub="新事件 / 收过了", role="mint")
d.edge(recv, auth, src="B", dst="T")
d.edge(auth, parse, "通过", src="B", dst="T")
d.edge(parse, store, "通过", src="B", dst="T")
d.edge(store, ok, "提交了", src="B", dst="T")
d.edge(auth, bad1, src="R", dst="L")
d.edge(parse, bad2, src="R", dst="L")
d.edge(store, retry, src="R", dst="L")

inbox = d.box(720, 550, 220, H, "inbox 表", sub="文件里，重启还在", role="soft")
work = d.box(720, 410, 220, H, "领一件", sub="claim：租约 60 秒", role="lav")
look = d.box(720, 270, 220, H, "查受影响的答复", sub="可能很慢，可能失败", role="lav")
done = d.box(720, 130, 220, H, "新增核对任务", sub="complete：同一事务", role="mint")
d.edge(inbox, work, src="T", dst="B")
d.edge(work, look, src="T", dst="B")
d.edge(look, done, "成功", src="T", dst="B")
d.edge(store, inbox, "insert", src=(1, 0.9), dst=(0.5, 1), points=[(340, 629), (340, 670), (830, 670)])
d.footer(40, 810, "读图：左边从上到下是一个请求，右边从下到上是后台的一次处理；发送方只等左边。", w=900)
export(d, NAME)
