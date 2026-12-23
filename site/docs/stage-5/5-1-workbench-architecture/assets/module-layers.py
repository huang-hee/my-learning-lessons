"""工作台的模块和依赖方向。DIAGRAM_KIT_SCRIPTS 指向 drawio_kit 所在目录。"""

import os
import sys
from pathlib import Path

sys.path.insert(0, os.environ.get("DIAGRAM_KIT_SCRIPTS", os.environ.get("PYTHONPATH", "")))
from drawio_kit import TOKENS, Diagram  # noqa: E402

TOKENS.update(title_size=25, subtitle_size=16, node_size=19, sub_size=15, edge_label_size=15)
d = Diagram("工作台的模块和依赖方向", "箭头指向被依赖的一方：只能从上往下，同一层互不依赖", scheme="macaron")

d.group(30, 110, 700, 104, "应用壳", label_size=16)
app = d.box(220, 140, 320, 60, "app", "路由、登录、布局、装配", role="key")

d.group(30, 252, 700, 206, "功能模块", label_size=16)
names = [
    ("session", "会话、输入、出处"),
    ("run", "时间线、回放"),
    ("approval", "人工确认"),
    ("flow", "流程画布"),
    ("extension", "规则、Skill、插件"),
    ("diagnostics", "排障、监控"),
]
for i, (name, sub) in enumerate(names):
    d.box(50 + i % 3 * 224, 292 + i // 3 * 78, 210, 62, name, sub, role="peach")

d.group(30, 496, 700, 236, "共享层", label_size=16)
shared = {}
for i, (name, sub) in enumerate(
    [("ui", "组件、令牌"), ("platform", "存储、文件、通知"), ("projection", "事件 → 状态"), ("gateway", "请求、事件流")]
):
    shared[name] = d.box(46 + i * 170, 536, 158, 62, name, sub, role="lav")
contracts = d.box(386, 652, 328, 60, "contracts", "事件、请求、错误的类型和校验", role="mint")

d.line(380, 200, 380, 252, arrow="block")
d.line(380, 458, 380, 496, arrow="block")
d.edge(shared["projection"], contracts, src="B", dst=(0.241, 0))
d.edge(shared["gateway"], contracts, src="B", dst=(0.759, 0))
d.box(30, 754, 700, 138, "", role="note")
d.text(48, 764, 660, 28, "容易画反的三条", size=17, bold=True)
for i, line in enumerate(
    [
        "flow 不读 run 里的组件状态，两边都从 projection 拿同一份运行状态。",
        "projection 发现缺号只报告，由功能模块让 gateway 重新订阅。",
        "ui 和 platform 不认识业务数据，传进去的是文字、数字和回调。",
    ]
):
    d.text(48, 794 + i * 30, 670, 28, line, size=16)
name = Path(__file__).with_suffix("")
d.save(str(name.with_suffix(".drawio")))
d.export(str(name.with_suffix(".drawio")), str(name.with_suffix(".png")), scale=d.scale_for(4000))
