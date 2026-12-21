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
ink, accent, muted = "#172033", "#7c3aed", "#475569"
draw.text((220, 150), "9.11 虚拟线程与平台线程边界", font=font(92), fill=ink)
draw.text((225, 290), "虚拟线程适合阻塞等待，平台线程模式保留明确并行度上限", font=font(42), fill=muted)
draw.rounded_rectangle((220, 760, 1050, 1340), radius=42, fill="#dbeafe", outline="#2563eb", width=8)
centered(draw, (220, 760, 1050, 1340), "Callable 任务\n快任务 / 慢任务", font(52), ink)
draw.rounded_rectangle((1450, 580, 2700, 1020), radius=42, fill="#ede9fe", outline=accent, width=8)
centered(draw, (1450, 580, 2700, 1020), "virtual = true\n每任务一个虚拟线程", font(50), ink)
draw.rounded_rectangle((1450, 1170, 2700, 1610), radius=42, fill="#fef3c7", outline="#d97706", width=8)
centered(draw, (1450, 1170, 2700, 1610), "virtual = false\n固定平台线程池 ≤ 32", font(50), ink)
draw.rounded_rectangle((3150, 820, 3980, 1370), radius=42, fill="#dcfce7", outline="#16a34a", width=8)
centered(draw, (3150, 820, 3980, 1370), "invokeAll\n按输入顺序返回\ntry-with-resources 关闭", font(48), ink)
arrow(draw, (1050, 1050), (1450, 800), accent)
arrow(draw, (1050, 1050), (1450, 1390), "#d97706")
arrow(draw, (2700, 800), (3150, 1030), accent)
arrow(draw, (2700, 1390), (3150, 1160), "#d97706")
draw.rounded_rectangle((900, 1810, 3300, 2080), radius=36, fill="#fee2e2", outline="#dc2626", width=8)
centered(draw, (900, 1810, 3300, 2080), "被中断时恢复 interrupt 标志，并把 InterruptedException 交给调用方", font(46), ink)
image.save(ROOT / "overview.png")
