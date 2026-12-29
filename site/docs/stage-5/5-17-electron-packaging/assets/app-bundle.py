"""用 drawio_kit 生成应用包里的几层，以及每一层由谁核对。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=19, sub_size=16, edge_label_size=16)
output = Path(__file__).with_suffix("")
d = Diagram("TravelPolicyDesk.app 里有什么", "左边是包里的几层，右边是每一层出问题时谁能发现", scheme="macaron")

rows = [
    ("Info.plist", "Bundle ID、版本、协议", "lav", "系统按它认应用", "改了 Bundle ID，就是另一个应用"),
    ("MacOS/TravelPolicyDesk", "启动用的小程序", "lav", "系统代码签名", "改一个字节，codesign 报错"),
    ("Frameworks/", "Chromium 和 Node，占了 99%", "lav", "Electron 公布的摘要", "打包之前核对压缩包"),
    ("Resources/app.asar", "主进程、预加载、页面", "mint", "系统代码签名", "谁都能读出来，没有加密"),
]
y = 112
for title, sub, role, check, detail in rows:
    layer = d.box(32, y, 340, 82, title, sub, role=role)
    guard = d.box(500, y, 380, 82, check, detail, role="ok" if "没有加密" not in detail else "note")
    d.edge(layer, guard, src="R", dst="L", dashed=True)
    y += 104
d.footer(32, y + 4, "读图：你写的代码只有最下面那一格，其余都是 Electron 带来的。")

source = str(output.with_suffix(".drawio"))
d.save(source)
d.export(source, str(output.with_suffix(".png")), scale=d.scale_for(4000))
