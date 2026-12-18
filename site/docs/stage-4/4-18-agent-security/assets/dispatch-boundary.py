"""配图：模型建议进入工具执行前，服务端分别核对哪些信息。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=21, sub_size=17, title_size=30, subhead_size=17, foot_size=15)
d = Diagram(
    "一次工具建议如何获得执行权",
    "应用分开传递资料，在服务端核对身份、能力和确认",
    scheme="macaron",
)
data = d.box(50, 115, 230, 72, "外部资料", "进入 evidence", role="ext")
model = d.box(50, 230, 230, 78, "模型建议", "工具、目标和参数", role="lav")
context = d.box(380, 230, 230, 78, "可信任务上下文", "登录身份、角色和任务", role="lav")
d.edge(data, model, src="B", dst="T")

d.band(30, 350, 600, 333, "执行", None, label_w=24)
scope = d.box(
    120, 382, 420, 72, "检查身份与能力范围", "工具、目标或正文越界时停止", role="key"
)
d.edge(model, scope, src="B", dst=(0.25, 0), points=[(165, 335), (225, 335)])
d.edge(context, scope, src="B", dst=(0.75, 0), points=[(495, 335), (435, 335)])

read = d.box(60, 575, 235, 76, "查阅工具", "通过检查后立即执行", role="mint")
publish = d.box(365, 575, 235, 76, "发布工具", "仅记录一次模拟发布", role="mint")
approve = d.box(
    365, 480, 235, 68, "核对并消耗确认", "绑定原用户、任务和建议", role="peach"
)
d.edge(scope, read, src=(0.25, 1), dst="T", points=[(225, 509), (177.5, 509)])
d.edge(scope, approve, src=(0.75, 1), dst="T", points=[(435, 466), (482.5, 466)])
d.edge(approve, publish, src="B", dst="T")

d.footer(45, 704, "没有匹配的确认时，发布等待；查阅路径无需确认。", w=580)
OUT = Path(__file__).with_suffix("")
d.save(str(OUT.with_suffix(".drawio")))
d.export(
    str(OUT.with_suffix(".drawio")),
    str(OUT.with_suffix(".png")),
    scale=d.scale_for(4000),
)
