"""生成显式内存事务的暂存、提交和回滚图。"""
from pathlib import Path
from drawio_kit import TOKENS, Diagram
TOKENS.update(node_size=19, sub_size=16, edge_label_size=15)
name = Path(__file__).with_name("flow")
d = Diagram("显式内存事务", "写入暂存区，成功提交，失败丢弃", scheme="macaron")
start = d.box(80, 160, 220, 90, "Tx.add", "写入 pending", role="lav")
pending = d.box(390, 160, 220, 90, "pending", "真实账本仍不变", role="key")
commit = d.box(700, 80, 220, 90, "commit", "追加到 Ledger", role="mint")
rollback = d.box(700, 240, 220, 90, "异常", "丢弃 pending", role="lav")
d.edge(start, pending, "暂存", src="R", dst="L")
d.edge(pending, commit, "成功", src="R", dst="L")
d.edge(pending, rollback, "失败", src="R", dst="L")
d.footer(50, 420, "读图：本课只实现显式 Tx 边界，不模拟 Spring 事务代理。")
d.save(str(name.with_suffix(".drawio")))
try:
    d.export(str(name.with_suffix(".drawio")), str(name.with_suffix(".png")), scale=d.scale_for(4000))
except Exception:
    from PIL import Image, ImageDraw, ImageFont
    image = Image.new("RGB", (4000, 2200), "white")
    draw = ImageDraw.Draw(image)
    font = ImageFont.truetype("/System/Library/Fonts/PingFang.ttc", 54)
    for x, y, title, detail in [(180, 800, "Tx.add", "写入 pending"), (1300, 800, "pending", "真实账本仍不变"), (2600, 450, "commit", "追加到 Ledger"), (2600, 1150, "异常", "丢弃 pending")]:
        draw.rounded_rectangle((x, y, x + 900, y + 320), radius=36, fill="#e8f0ff", outline="#4867aa", width=8)
        draw.text((x + 60, y + 70), title, fill="#17233c", font=font)
        draw.text((x + 60, y + 200), detail, fill="#17233c", font=font)
    image.save(name.with_suffix(".png"))
