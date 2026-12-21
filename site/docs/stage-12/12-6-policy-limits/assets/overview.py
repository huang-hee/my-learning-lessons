"""入口策略和业务授权流程。将 diagram-kit 的 scripts 目录加入 PYTHONPATH 后运行。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(title_size=26, subtitle_size=15, node_size=17, sub_size=14)
name = Path(__file__).with_suffix("")
diagram = Diagram(
    "限流与策略边车",
    "可信请求先通过入口策略，获准后再进入 Node BFF 检查业务权限。",
    scheme="macaron",
)

diagram.band(40, 120, 920, 110, "入口", "Rust Edge")
diagram.band(40, 290, 920, 110, "入口策略", "PolicySidecar")
diagram.band(40, 470, 920, 110, "业务授权", "Node BFF")

edge = diagram.box(380, 140, 220, 70, "传入可信上下文", "来自已鉴权的 Edge", role="lav")
policy = diagram.box(380, 310, 220, 70, "判断入口策略", "方法、路径、角色、大小及限额", role="key")
deny = diagram.box(720, 310, 220, 70, "拒绝并停止转发", "权限不足 403 · 速率超限 429", role="bad", shape="pill")
bff = diagram.box(380, 490, 220, 70, "检查业务权限", "审批状态与资源归属", role="lav")

diagram.edge(edge, policy, src="B", dst="T")
diagram.edge(policy, deny, "Deny", src="R", dst="L")
diagram.edge(policy, bff, "Allow", src="B", dst="T")

bottom = diagram.panel(
    40, 610, 920, "拒绝结果",
    [
        "课程边车以 code / reason 描述拒绝。图中 HTTP 状态是 Edge 的映射示例。",
        "Webhook 路径可加签名校验，Trace 上下文关联 requestId 与 runId。",
    ],
)
diagram.legend(40, bottom + 18, [("lav", "请求处理"), ("key", "入口策略"), ("bad", "拒绝")])
diagram.footer(40, bottom + 50, "读图：策略通过后进入 BFF，策略拒绝则在入口结束。")

diagram.save(str(name.with_suffix(".drawio")))
diagram.export(
    str(name.with_suffix(".drawio")),
    str(name.with_suffix(".png")),
    scale=diagram.scale_for(4000),
)
