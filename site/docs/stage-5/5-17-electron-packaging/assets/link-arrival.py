"""用 drawio_kit 生成链接到达主进程的三种情况。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=19, sub_size=16, edge_label_size=16)
output = Path(__file__).with_suffix("")
d = Diagram("同一条链接，三种到法", "左边是用户点链接时应用的样子，全部先进收件箱", scheme="macaron")

cases = [
    ("应用没开", "macOS：open-url，早于 ready", "Windows、Linux：process.argv"),
    ("应用开着", "macOS：open-url", "Windows、Linux：second-instance"),
    ("开着，但没登录", "事件和上面一样", "页面还不能显示制度"),
]
y = 112
boxes = []
for title, first, second in cases:
    boxes.append(d.box(32, y, 330, 104, title, f"{first}\n{second}", role="lav"))
    y += 134
inbox = d.box(416, 112, 230, 372, "收件箱", "解析，不认识的丢掉\n只留最新的一条\n等窗口和登录都就绪", role="mint")
for box in boxes:
    d.edge(box, inbox, src="R", dst="L")
page = d.box(700, 236, 230, 124, "页面打开制度", "交出去就清掉，只开一次\n能不能看由服务端决定", role="ok")
d.edge(inbox, page, src="R", dst="L")
d.footer(32, y + 4, "读图：收件箱在主进程里，页面还没好、没登录时，链接先留在这里。")

source = str(output.with_suffix(".drawio"))
d.save(source)
d.export(source, str(output.with_suffix(".png")), scale=d.scale_for(4000))
