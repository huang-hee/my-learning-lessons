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
ink, accent, muted = "#172033", "#2563eb", "#475569"
draw.text((220, 150), "9.9 线程、锁与内存可见性", font=font(92), fill=ink)
draw.text((225, 290), "volatile 保证可见，synchronized 让读改写互斥并建立同步边界", font=font(42), fill=muted)
boxes = [(220, 760, 1120, 1320, "线程 A\n读取 value"), (1600, 760, 2500, 1320, "synchronized\nincrement()\n同一把锁"), (2980, 760, 3880, 1320, "线程 B\n读取最新 value")]
for box, fill in zip(boxes, ["#dbeafe", "#fef3c7", "#dcfce7"]):
    draw.rounded_rectangle(box[:4], radius=42, fill=fill, outline=accent, width=8)
    centered(draw, box[:4], box[4], font(52), ink)
arrow(draw, (1120, 1040), (1600, 1040), accent)
arrow(draw, (2500, 1040), (2980, 1040), accent)
draw.rounded_rectangle((700, 1600, 3500, 1930), radius=36, fill="#ede9fe", outline="#7c3aed", width=8)
centered(draw, (700, 1600, 3500, 1930), "volatile value：同步边界外的读取也能观察到已提交的计数", font(48), ink)
draw.text((890, 2090), "并发递增次数 = 最终计数，避免 value++ 的丢失更新", font=font(48), fill=ink)
image.save(ROOT / "overview.png")
