from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent
FONT = "/System/Library/Fonts/STHeiti Medium.ttc"

def font(size):
    return ImageFont.truetype(FONT, size)

def centered(draw, box, text, text_font, fill):
    left, top, right, bottom = box
    bounds = draw.multiline_textbbox((0, 0), text, font=text_font, align="center", spacing=12)
    x = left + (right - left - (bounds[2] - bounds[0])) / 2
    y = top + (bottom - top - (bounds[3] - bounds[1])) / 2 - bounds[1]
    draw.multiline_text((x, y), text, font=text_font, fill=fill, align="center", spacing=12)

def arrow(draw, start, end, color):
    draw.line((start, end), fill=color, width=14)
    x2, y2 = end
    draw.polygon([(x2, y2), (x2 - 30, y2 - 18), (x2 - 30, y2 + 18)], fill=color)

image = Image.new("RGB", (4200, 2400), "#f8fafc")
draw = ImageDraw.Draw(image)
ink, accent, muted = "#172033", "#0f766e", "#475569"
draw.text((220, 150), "9.10 线程池与异步收集", font=font(92), fill=ink)
draw.text((225, 290), "任务交给调用方的执行器，完成后按输入顺序汇总结果", font=font(42), fill=muted)
draw.rounded_rectangle((220, 800, 1050, 1320), radius=42, fill="#dbeafe", outline="#2563eb", width=8)
centered(draw, (220, 800, 1050, 1320), "调用方\n任务列表 + ExecutorService", font(50), ink)
draw.rounded_rectangle((1450, 650, 2750, 1480), radius=42, fill="#ccfbf1", outline=accent, width=8)
centered(draw, (1450, 650, 2750, 900), "传入执行器", font(52), ink)
for y, label in [(1020, "任务 A"), (1190, "任务 B"), (1360, "任务 C")]:
    draw.rounded_rectangle((1650, y - 55, 2550, y + 55), radius=25, fill="#f0fdfa", outline=accent, width=5)
    centered(draw, (1650, y - 55, 2550, y + 55), label, font(40), ink)
draw.rounded_rectangle((3150, 800, 3980, 1320), radius=42, fill="#fef3c7", outline="#d97706", width=8)
centered(draw, (3150, 800, 3980, 1320), "allOf\n按输入顺序\n返回 List", font(50), ink)
arrow(draw, (1050, 1060), (1450, 1060), accent)
arrow(draw, (2750, 1060), (3150, 1060), accent)
draw.rounded_rectangle((900, 1730, 3300, 2020), radius=36, fill="#ede9fe", outline="#7c3aed", width=8)
centered(draw, (900, 1730, 3300, 2020), "异常保留在 CompletableFuture 中，由调用方 join/get 观察", font(48), ink)
image.save(ROOT / "overview.png")
