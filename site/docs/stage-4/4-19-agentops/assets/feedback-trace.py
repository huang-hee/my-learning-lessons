"""反馈如何找到原来的请求及步骤。依赖 diagram-kit 与 draw.io。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=19, sub_size=16)
base = Path(__file__).with_suffix("")
diagram = Diagram(
    "从反馈找到当时的请求",
    "一次检索失败，模型步骤被跳过",
    scheme="macaron",
)

diagram.band(40, 115, 560, 126, "反馈", "", label_w=102)
feedback = diagram.box(190, 133, 260, 90, "用户标记没帮助", "trace_id = run-42", role="lav")

diagram.band(40, 261, 560, 294, "追踪记录", "", label_w=102)
root = diagram.box(
    190, 279, 260, 96, "agent · error", "run-42 · prompt-v2\nspan_id = agent", role="key"
)
retrieval = diagram.box(
    159, 437, 192, 94, "retrieval · error", "parent_id = agent\n12 ms", role="lav"
)
model = diagram.box(380, 437, 192, 94, "model · skipped", "parent_id = agent\n未调用", role="lav")

diagram.edge(feedback, root, src="B", dst="T")
diagram.edge(root, retrieval, src="BL", dst="T")
diagram.edge(root, model, src="BR", dst="T", points=[(385, 402), (476, 402)])
diagram.footer(40, 574, "读图：先按 trace_id 找请求，再按 parent_id 找它的两个子步骤。")
diagram.save(str(base.with_suffix(".drawio")))
diagram.export(
    str(base.with_suffix(".drawio")),
    str(base.with_suffix(".png")),
    scale=diagram.scale_for(4000),
)
