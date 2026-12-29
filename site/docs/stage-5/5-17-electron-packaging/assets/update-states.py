"""用 drawio_kit 生成更新的状态，以及每一步失败之后从哪里重来。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=19, sub_size=16, edge_label_size=16)
output = Path(__file__).with_suffix("")
d = Diagram("一次更新要走的几步", "左边一列是正常的走法，右边是失败之后显示什么、从哪里重来", scheme="macaron")

steps = [
    ("checking", "取清单，先核对签名", "none　不用更新", "untrusted、network → 重新检查"),
    ("available", "告诉用户有新版", None, None),
    ("downloading", "边收边算摘要，设三个上限", "丢掉收到的内容", "stalled、corrupt → 重新下载"),
    ("ready", "包已核对，等用户说重启", None, None),
    ("installing", "再核对一遍，换掉应用包", "把旧版放回原处", "install_failed → 重新安装"),
]
previous = None
y = 112
labels = [None, "有新版", "用户点下载", "收完，摘要一致", "用户点重启"]
for (title, sub, stop, retry), label in zip(steps, labels):
    waits = stop is None
    step = d.box(32, y, 360, 78, title, sub, role="mint" if waits else "lav")
    if stop:
        failed = d.box(540, y, 360, 78, stop, retry, role="bad", sub_color="#33384A")
        d.edge(step, failed, "停下", src="R", dst="L", dashed=True)
    if previous:
        d.edge(previous, step, label, src="B", dst="T")
    previous = step
    y += 130
done = d.box(32, y, 360, 78, "新版启动", "页面加载好了，才删掉旧版", role="ok")
d.edge(previous, done, "退出再打开", src="B", dst="T")
d.footer(32, y + 100, "读图：绿框在等用户，可以停很久。安装时发现包坏了是例外，要从下载重来。")

source = str(output.with_suffix(".drawio"))
d.save(source)
d.export(source, str(output.with_suffix(".png")), scale=d.scale_for(4000))
