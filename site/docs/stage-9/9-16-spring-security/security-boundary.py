from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

WIDTH, HEIGHT = 4000, 2200
BACKGROUND = (248, 250, 252)
COLORS = [(219, 234, 254), (220, 252, 231), (254, 249, 195), (254, 226, 226), (237, 233, 254), (224, 242, 254)]

def main():
    image = Image.new("RGB", (WIDTH, HEIGHT), BACKGROUND)
    draw = ImageDraw.Draw(image)
    font_path = "/System/Library/Fonts/PingFang.ttc"
    try:
        font = ImageFont.truetype(font_path, 72)
        small = ImageFont.truetype(font_path, 48)
    except OSError:
        font = ImageFont.load_default(size=72)
        small = ImageFont.load_default(size=48)
    labels = ['HTTP 请求', 'SecurityFilterChain\nURL 认证', 'fake issuer\n完整匹配', '@PreAuthorize\n方法权限', '角色 + owner', '允许 / 拒绝']
    box_width, box_height, gap = 520, 300, 100
    start_x = (WIDTH - (len(labels) * box_width + (len(labels) - 1) * gap)) // 2
    y = (HEIGHT - box_height) // 2
    for index, label in enumerate(labels):
        x = start_x + index * (box_width + gap)
        draw.rounded_rectangle((x, y, x + box_width, y + box_height), radius=36, fill=COLORS[index % len(COLORS)], outline=(71, 85, 105), width=6)
        lines = label.split("\n")
        top = y + (box_height - len(lines) * 72) // 2
        for line in lines:
            bounds = draw.textbbox((0, 0), line, font=font)
            draw.text((x + (box_width - (bounds[2] - bounds[0])) / 2, top), line, fill=(15, 23, 42), font=font)
            top += 82
        if index < len(labels) - 1:
            x1 = x + box_width + 18
            x2 = x + box_width + gap - 18
            cy = y + box_height // 2
            draw.line((x1, cy, x2, cy), fill=(51, 65, 85), width=8)
            draw.polygon([(x2, cy), (x2 - 28, cy - 18), (x2 - 28, cy + 18)], fill=(51, 65, 85))
    output = Path(__file__).with_name("security-boundary.png")
    image.save(output, format="PNG", optimize=False)
    print(f"{output}: {image.size[0]}x{image.size[1]}")

if __name__ == "__main__":
    main()
