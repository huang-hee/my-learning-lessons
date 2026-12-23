"""配图：双亲委派，和练习里改过顺序的加载器各怎么找类。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=17, sub_size=14, edge_label_size=14)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "loader-delegation")

d = Diagram("加载一个类时，先问谁", "左边是默认规则，右边是练习里的 PluginClassLoader", scheme="macaron")

d.group(40, 112, 380, 560, "默认：先问父加载器")
boot = d.box(90, 156, 280, 70, "启动类加载器", "java.base 里的 String、List", role="lav")
plat = d.box(90, 286, 280, 70, "platform", "java.sql 等模块", role="lav")
app = d.box(90, 416, 280, 70, "app", "类路径：自己的代码和依赖", role="apricot")
own = d.box(90, 546, 280, 84, "自定义加载器", "都没找到，才调用自己的 findClass", role="mint")
for low, high in ((own, app), (app, plat), (plat, boot)):
    d.edge(low, high, "先问", src=(0.3, 0), dst=(0.3, 1))
    d.edge(high, low, "没有", src=(0.7, 1), dst=(0.7, 0), dashed=True)

d.group(460, 112, 390, 560, "PluginClassLoader：先看自己")
ask = d.box(505, 156, 300, 70, "loadClass(名字)", role="key")
shared = d.box(505, 286, 300, 70, "java. 开头，或者是 Tool？", role="peach")
mine = d.box(505, 416, 300, 70, "插件目录里有吗？", "findClass", role="mint")
parent = d.box(505, 546, 300, 84, "交给父加载器 app", "再按左边的规则往上问", role="apricot")
d.edge(ask, shared, src="B", dst="T")
d.edge(shared, mine, "不是", src="B", dst="T")
d.edge(mine, parent, "没有", src="B", dst="T")
d.edge(shared, parent, "是", src="R", dst="R", points=[(828, 321), (828, 588)])

d.legend(40, 696, [("lav", "JDK 自带的类"), ("apricot", "程序的类路径"), ("mint", "插件目录")])
d.footer(40, 728, "读图：左边实线往上问，虚线是没找到、退回下一层。右边只有 java 开头的类和 Tool 直接往上问。", w=800)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
