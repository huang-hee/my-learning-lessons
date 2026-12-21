"""用业务冒烟验证配置回滚。将 diagram-kit 的 scripts 目录加入 PYTHONPATH 后运行。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(title_size=34, subtitle_size=22, node_size=28, sub_size=24, edge_width=2)
name = Path(__file__).with_suffix("")
diagram = Diagram(
    "怎么证明回滚有效？",
    "用公开入口的新旧会话验证业务恢复",
    scheme="macaron",
)

diagram.group(40, 120, 440, 608, "本地 Edge 配置回滚演练", label_size=26)
baseline = diagram.box(
    60, 174, 400, 88, "确认原配置可用",
    "公开入口能创建和查询会话", role="lav",
)
failure = diagram.box(
    60, 302, 400, 114, "用候选配置重启 Edge",
    "去掉 POLICY_URL\n健康返回 200，会话返回 503", role="bad",
)
rollback = diagram.box(
    60, 456, 400, 98, "恢复原配置并重启",
    "从公开入口重跑业务冒烟", role="key",
)
verified = diagram.box(
    60, 594, 400, 114, "确认业务恢复",
    "读取原有会话\n新建并查询新会话", role="ok",
)

diagram.edge(baseline, failure, src="B", dst="T")
diagram.edge(failure, rollback, src="B", dst="T")
diagram.edge(rollback, verified, src="B", dst="T")

diagram.box(
    40, 768, 440, 148, "用于发布时",
    "候选版本须通过健康检查与业务冒烟\n失败即恢复上一可用服务版本\n按同一口径复验健康和业务", role="note",
    align="left", extra="spacingLeft=18;",
)

diagram.save(str(name.with_suffix(".drawio")))
diagram.export(
    str(name.with_suffix(".drawio")),
    str(name.with_suffix(".png")),
    scale=diagram.scale_for(4200),
)
