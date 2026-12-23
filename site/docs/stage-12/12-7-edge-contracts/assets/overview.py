"""Edge 策略故障和审计流程。将 diagram-kit 的 scripts 目录加入 PYTHONPATH 后运行。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(title_size=26, subtitle_size=15, node_size=17, sub_size=14)
name = Path(__file__).with_suffix("")
diagram = Diagram(
    "Edge 契约与故障处理",
    "区分策略明确拒绝和策略不可用，并从已鉴权的 Edge 上下文构造审计记录。",
    scheme="macaron",
)

diagram.band(40, 120, 970, 110, "可信入口", "Rust Edge")
diagram.band(40, 285, 970, 100, "查询策略", "PolicySidecar")
diagram.band(40, 450, 970, 240, "处理结果", "Rust Edge")

edge = diagram.box(450, 140, 220, 70, "已鉴权的 Edge", "注入可信元数据")
audit = diagram.box(750, 140, 240, 70, "构造审计上下文", "requestId · tenantId · subjectId", role="mint")
policy = diagram.box(450, 300, 220, 70, "获取策略结果", "有没有答复，答复是什么", role="key")
allowed = diagram.box(190, 470, 220, 70, "继续处理", "policy_checked", role="ok", shape="pill")
denied = diagram.box(450, 470, 220, 70, "拒绝请求", "PolicyDenied", role="bad", shape="pill")
failure = diagram.box(760, 470, 220, 70, "检查降级配置", "是否显式开启 fail_open？", role="apricot")
fail_closed = diagram.box(450, 600, 220, 70, "失败关闭", "PolicyUnavailable", role="bad", shape="pill")
degraded = diagram.box(760, 600, 220, 70, "记录降级状态", "policy_degraded", role="ok", shape="pill")

diagram.edge(edge, policy, src="B", dst="T")
diagram.edge(edge, audit, src="R", dst="L")
diagram.edge(policy, allowed, "时限内允许", src="BL", dst="T", points=[(505, 410), (300, 410)])
diagram.edge(policy, denied, "拒绝，不论早晚", src="B", dst="T")
diagram.edge(policy, failure, "没有答复，或允许来得太晚", src="BR", dst="T", points=[(615, 410), (870, 410)])
diagram.edge(failure, fail_closed, "未开启（默认）", src="L", dst="T", points=[(710, 505), (710, 565), (560, 565)])
diagram.edge(failure, degraded, "已开启", src="B", dst="T")

bottom = diagram.panel(
    40, 720, 970, "审计与重试",
    [
        "审计字段缺失、空白或重复时返回 InvalidAuditContext。",
        "降级放行要留下记录：谁、哪个租户、哪个端点、为什么没有拿到策略答复。",
        "需要重试时，用随尝试次数增长且有上限的退避间隔。",
    ],
)
diagram.legend(
    40, bottom + 18,
    [("key", "策略调用"), ("mint", "审计上下文"), ("apricot", "故障判断"), ("ok", "继续或降级"), ("bad", "停止请求")],
)
diagram.footer(40, bottom + 50, "读图：已经拿到的拒绝一律生效，只有没拿到可用的答复才检查降级配置。")

diagram.save(str(name.with_suffix(".drawio")))
diagram.export(
    str(name.with_suffix(".drawio")),
    str(name.with_suffix(".png")),
    scale=diagram.scale_for(4000),
)
