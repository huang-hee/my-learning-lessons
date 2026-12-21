"""生成数据访问接口隔离图。"""
from pathlib import Path
from drawio_kit import TOKENS, Diagram
TOKENS.update(node_size=19, sub_size=16, edge_label_size=15)
name = Path(__file__).with_name("flow")
d = Diagram("数据访问", "业务服务依赖接口，存储实现可以替换", scheme="macaron")
service = d.box(100, 150, 240, 90, "SessionService", "只依赖 SessionStore", role="key")
api = d.box(450, 150, 240, 90, "SessionStore", "find · save", role="lav")
memory = d.box(800, 80, 220, 90, "内存实现", "Map + Optional", role="mint")
jpa = d.box(800, 220, 220, 90, "JPA 实现", "实体映射", role="mint")
mybatis = d.box(800, 360, 220, 90, "MyBatis 实现", "显式 SQL", role="mint")
d.edge(service, api, "调用", src="R", dst="L")
d.edge(api, memory, "替换", src="R", dst="L")
d.edge(api, jpa, "替换", src="R", dst="L")
d.edge(api, mybatis, "替换", src="R", dst="L")
d.footer(50, 520, "读图：业务规则停留在服务层，持久化细节留在接口实现。")
d.save(str(name.with_suffix(".drawio")))
try:
    d.export(str(name.with_suffix(".drawio")), str(name.with_suffix(".png")), scale=d.scale_for(4000))
except Exception:
    from PIL import Image, ImageDraw, ImageFont
    image = Image.new("RGB", (4000, 2200), "white")
    draw = ImageDraw.Draw(image)
    font = ImageFont.truetype("/System/Library/Fonts/PingFang.ttc", 54)
    for x, y, title, detail in [(180, 700, "SessionService", "只依赖 SessionStore"), (1300, 700, "SessionStore", "find · save"), (2600, 350, "内存实现", "Map + Optional"), (2600, 900, "JPA 实现", "实体映射"), (2600, 1450, "MyBatis 实现", "显式 SQL")]:
        draw.rounded_rectangle((x, y, x + 900, y + 300), radius=36, fill="#e8f0ff", outline="#4867aa", width=8)
        draw.text((x + 60, y + 60), title, fill="#17233c", font=font)
        draw.text((x + 60, y + 180), detail, fill="#17233c", font=font)
    image.save(name.with_suffix(".png"))
