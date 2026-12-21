"""生成 Spring 容器的注册、注入和关闭流程图。"""
from pathlib import Path
from drawio_kit import TOKENS, Diagram
TOKENS.update(node_size=19, sub_size=16, edge_label_size=15)
name = Path(__file__).with_name("flow")
d = Diagram("Spring 容器", "注册依赖、构造服务、按生命周期关闭", scheme="macaron")
registry = d.box(100, 150, 240, 90, "注册表", "类型 → 实例", role="lav")
service = d.box(450, 150, 240, 90, "Service", "构造器接收 Clock", role="key")
close = d.box(450, 350, 240, 90, "关闭容器", "通知 CloseableBean", role="mint")
d.edge(registry, service, "get 后注入", src="R", dst="L")
d.edge(service, close, "生命周期结束", src="B", dst="T")
d.footer(50, 500, "读图：依赖在组装处登记，服务只接收显式参数。")
d.save(str(name.with_suffix(".drawio")))
try:
    d.export(str(name.with_suffix(".drawio")), str(name.with_suffix(".png")), scale=d.scale_for(4000))
except Exception:
    from PIL import Image, ImageDraw, ImageFont
    image = Image.new("RGB", (4000, 2200), "white")
    draw = ImageDraw.Draw(image)
    font = ImageFont.truetype("/System/Library/Fonts/PingFang.ttc", 54)
    for x, y, title, detail in [(400, 500, "注册表", "类型 → 实例"), (1800, 500, "Service", "构造器接收 Clock"), (1800, 1200, "关闭容器", "通知 CloseableBean")]:
        draw.rounded_rectangle((x, y, x + 1000, y + 360), radius=36, fill="#e8f0ff", outline="#4867aa", width=8)
        draw.text((x + 60, y + 80), title, fill="#17233c", font=font)
        draw.text((x + 60, y + 210), detail, fill="#17233c", font=font)
    image.save(name.with_suffix(".png"))
