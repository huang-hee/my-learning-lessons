"""配图：同一容器下的两类按钮从主题取值。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=18, sub_size=16, edge_label_size=16)
NAME = Path(__file__).with_suffix("")

d = Diagram("主题从工作台流到按钮", "data-theme 改变令牌值，组件继续消费同一组名称", scheme="macaron")
root = d.box(154, 114, 360, 74, "工作台 .workbench", "data-theme = light / dark", role="key")
tokens = d.box(154, 246, 360, 88, "语义令牌", "--action-bg、--ink、--focus-ring", role="lav")
action = d.box(44, 416, 270, 82, "ActionButton", "primary / secondary", role="peach")
icon = d.box(358, 416, 270, 82, "IconButton", "复用次按钮与焦点环", role="ext")

d.edge(root, tokens, "选择对应值", src="B", dst="T")
d.edge(tokens, action, "继承", src="BL", dst="T", points=[(244, 374), (179, 374)])
d.edge(tokens, icon, "继承", src="BR", dst="T", points=[(424, 374), (493, 374)])
d.edge(icon, action, src="L", dst="R", dashed=True)
d.footer(48, 540, "实线表示取值路径，虚线表示 IconButton 复用 ActionButton。")
d.save(str(NAME) + ".drawio")
d.export(str(NAME) + ".drawio", str(NAME) + ".png", scale=d.scale_for(4100))
