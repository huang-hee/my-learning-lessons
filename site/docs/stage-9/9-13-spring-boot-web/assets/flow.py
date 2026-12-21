"""生成 Spring Boot Web 的校验、HTTP 和 SSE 流程图。"""
from pathlib import Path
from drawio_kit import TOKENS, Diagram
TOKENS.update(node_size=19, sub_size=16, edge_label_size=15)
name = Path(__file__).with_name("flow")
d = Diagram("Spring Boot Web", "请求校验后进入控制器，再按顺序发送 SSE", scheme="macaron")
request = d.box(70, 150, 220, 90, "HTTP 请求", "POST /chat 或 GET /stream", role="lav")
valid = d.box(390, 150, 220, 90, "Bean Validation", "@Valid · @NotBlank", role="key")
controller = d.box(710, 150, 220, 90, "Controller", "回显或生成 token", role="mint")
stream = d.box(710, 350, 220, 90, "SSE 响应", "text/event-stream · 保序", role="lav")
d.edge(request, valid, "入口", src="R", dst="L")
d.edge(valid, controller, "通过", src="R", dst="L")
d.edge(controller, stream, "逐项发送", src="B", dst="T")
d.footer(50, 500, "读图：无效请求在入口失败，流式响应保留码点顺序。")
d.save(str(name.with_suffix(".drawio")))
try:
    d.export(str(name.with_suffix(".drawio")), str(name.with_suffix(".png")), scale=d.scale_for(4000))
except Exception:
    from PIL import Image, ImageDraw, ImageFont
    image = Image.new("RGB", (4000, 2200), "white")
    draw = ImageDraw.Draw(image)
    font = ImageFont.truetype("/System/Library/Fonts/PingFang.ttc", 54)
    for x, y, title, detail in [(180, 600, "HTTP 请求", "POST /chat 或 GET /stream"), (1300, 600, "Bean Validation", "@Valid · @NotBlank"), (2500, 600, "Controller", "回显或生成 token"), (2500, 1300, "SSE 响应", "text/event-stream · 保序")]:
        draw.rounded_rectangle((x, y, x + 900, y + 360), radius=36, fill="#e8f0ff", outline="#4867aa", width=8)
        draw.text((x + 60, y + 80), title, fill="#17233c", font=font)
        draw.text((x + 60, y + 210), detail, fill="#17233c", font=font)
    image.save(name.with_suffix(".png"))
