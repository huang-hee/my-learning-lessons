"""BFF 业务鉴权。将 diagram-kit 的 scripts 目录加入 PYTHONPATH 后运行。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(title_size=30, subtitle_size=18, node_size=24, sub_size=19, edge_label_size=17)
name = Path(__file__).with_suffix("")
diagram = Diagram(
    "BFF 如何沿资源归属鉴权",
    "以提交工具审批为例，沿运行和会话查到工作区。",
    scheme="macaron",
)

diagram.group(40, 115, 500, 150, "身份与操作权限", label_size=18)
diagram.group(40, 310, 500, 340, "SQLite 中的资源归属", label_size=18)

identity = diagram.box(95, 160, 390, 80, "校验 Edge 上下文与 scope", "可信 tenantId · subjectId · approvals:write")

run = diagram.box(105, 355, 370, 70, "运行", "按 runId 查到 sessionId")
session = diagram.box(105, 455, 370, 70, "会话", "按 sessionId 查到 workspaceId")
workspace = diagram.box(105, 555, 370, 70, "工作区", "取出所有者的 tenantId 及 subjectId")

check = diagram.box(180, 700, 220, 100, "租户和主体\n均匹配？", role="key", shape="diamond")
allowed = diagram.box(55, 880, 195, 80, "允许审批", "调用上游", role="ok", shape="pill")
denied = diagram.box(330, 880, 195, 80, "拒绝访问", "按资源未找到处理", role="bad", shape="pill")

diagram.edge(identity, run, src="B", dst="T")
diagram.edge(run, session, src="B", dst="T")
diagram.edge(session, workspace, src="B", dst="T")
diagram.edge(workspace, check, src="B", dst="T")
diagram.edge(check, allowed, "匹配", src="L", dst="T", points=[(152.5, 750)], label_offset=0.32)
diagram.edge(check, denied, "不匹配", src="R", dst="T", points=[(427.5, 750)], label_offset=0.32)

diagram.text(40, 985, 500, 40, "任一资源查不到，直接返回未找到。", size=18, color=diagram.t.muted)

diagram.save(str(name.with_suffix(".drawio")))
diagram.export(
    str(name.with_suffix(".drawio")),
    str(name.with_suffix(".png")),
    scale=diagram.scale_for(4000),
)
