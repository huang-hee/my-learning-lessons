"""配图：一个单例 Bean 从登记到销毁经过的步骤。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=16, sub_size=14, edge_label_size=14)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "bean-lifecycle")

d = Diagram("一个单例 Bean 的一生", "左边每个 Bean 各走一遍，右边整个容器走一遍", scheme="macaron")

d.group(30, 104, 390, 560, "refresh：逐个创建", label_size=16)
d.group(440, 104, 340, 280, "全部建好之后", label_size=16)
d.group(440, 408, 340, 256, "close：倒序销毁", label_size=16)

left = [
    ("读出 Bean 定义", "先把全部定义读完，还没有对象", "ext"),
    ("构造器", "依赖先建好，作为参数传进来", "lav"),
    ("属性填充", "@Autowired 的字段和方法", "lav"),
    ("后处理器：初始化之前", "postProcessBeforeInitialization", "peach"),
    ("@PostConstruct", "依赖都齐了，打开文件、读缓存", "mint"),
    ("后处理器：初始化之后", "代理在这一步套上", "peach"),
    ("放进单例池", "注入给别的 Bean 的就是它", "key"),
]
prev = None
for i, (name, sub, role) in enumerate(left):
    extra = {"sub_color": d.t.bg} if role == "key" else {}
    node = d.box(50, 144 + i * 74, 350, 54, name, sub, role=role, **extra)
    if prev is not None:
        d.edge(prev, node, src="B", dst="T")
    prev = node

start = d.box(460, 144, 300, 54, "SmartLifecycle.start", "开始接活：监听端口、取任务", role="mint")
ready = d.box(460, 218, 300, 54, "ContextRefreshedEvent", "@EventListener 收到", role="ext")
use = d.box(460, 292, 300, 54, "使用中", "所有线程共用这一个对象", role="white")
stop = d.box(460, 448, 300, 54, "SmartLifecycle.stop", "不再接新的活", role="mint")
pre = d.box(460, 522, 300, 54, "@PreDestroy", "写回文件、关闭连接", role="mint")
gone = d.box(460, 596, 300, 54, "被它依赖的 Bean 再销毁", "所以这时还能用它们", role="white")

d.edge(prev, start, src="R", dst="L", points=[(430, 615), (430, 171)])
d.edge(start, ready, src="B", dst="T")
d.edge(ready, use, src="B", dst="T")
d.edge(use, stop, src="B", dst="T")
d.edge(stop, pre, src="B", dst="T")
d.edge(pre, gone, src="B", dst="T")
d.text(30, 684, 750, 26, "读图：@PostConstruct 执行时代理还没有套上；别的 Bean 拿到的是最后放进单例池的那个。", size=14, color=d.t.muted)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
