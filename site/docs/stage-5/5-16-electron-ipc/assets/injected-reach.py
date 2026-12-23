"""用 drawio_kit 生成同一段恶意脚本在四种窗口设置下做到了什么。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=17, sub_size=15, band_size=17)
output = Path(__file__).with_suffix("")
d = Diagram("同一段恶意脚本能走到哪", "脚本已经在页面里运行，四列是四种窗口设置", scheme="macaron")

setups = ["三个选项\n全关", "选项打开\n通用 invoke", "本课设置\n没关网络出口", "本课设置"]
actions = [
    ("用 require 读任意文件", [1, 0, 0, 0]),
    ("调用内部频道", [1, 1, 0, 0]),
    ("用 fetch 把数据发出去", [1, 1, 0, 0]),
    ("用 WebRTC 把数据发出去", [1, 1, 1, 0]),
    ("打开新窗口", [1, 1, 0, 0]),
    ("拿到通知权限", [1, 1, 0, 0]),
    ("从另一个窗口读授权目录", [1, 1, 0, 0]),
    ("读授权目录", [1, 1, 1, 1]),
]
LEFT, STEP, ROW = 268, 150, 60
for index, setup in enumerate(setups):
    d.text(LEFT + index * STEP, 100, 136, 52, setup, size=17, bold=True, align="center")
y = 160
for name, reached in actions:
    d.band(32, y, LEFT + 4 * STEP - 32, ROW - 8, name, label_w=222)
    for index, value in enumerate(reached):
        text, role = ("做到了", "bad") if value else ("挡住", "ok")
        d.box(LEFT + index * STEP, y + 7, 136, 38, text, role=role, size=17)
    y += ROW
d.footer(32, y + 8, "读图：最后一行始终是红的。用户交给页面的东西，页面里的脚本也拿得到。")

source = str(output.with_suffix(".drawio"))
d.save(source)
d.export(source, str(output.with_suffix(".png")), scale=d.scale_for(4000))
