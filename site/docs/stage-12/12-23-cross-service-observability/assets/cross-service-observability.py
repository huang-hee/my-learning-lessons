"""三条旅程的业务证据与归属。将 diagram-kit 的 scripts 目录加入 PYTHONPATH 后运行。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(title_size=34, subtitle_size=22, node_size=26, sub_size=23, edge_width=2)
name = Path(__file__).with_suffix("")
diagram = Diagram(
    "跨服务结果怎么核对？",
    "沿业务标识追查同一工作区的三条旅程",
    scheme="macaron",
)

diagram.box(
    40, 120, 440, 112, "按权限读取工作区",
    "Edge 校验登录和权限\n服务校验租户与资源归属", role="key",
)

diagram.group(40, 270, 440, 168, "知识问答", label_size=26)
ingest = diagram.box(
    60, 320, 174, 100, "摄取和检索",
    "上传制度文件\n查找相关片段", role="lav",
)
citations = diagram.box(
    286, 320, 174, 100, "核对引用",
    "可定位原文\n无证据就拒答", role="mint",
)

diagram.group(40, 462, 440, 168, "受控执行", label_size=26)
approval = diagram.box(
    60, 512, 174, 100, "计划和审批",
    "人工批准后\n交给 Go 执行", role="lav",
)
replay = diagram.box(
    286, 512, 174, 100, "回放任务",
    "按 runId 查\n取消和重试", role="mint",
)

diagram.group(40, 654, 440, 168, "企业回执", label_size=26)
delivery = diagram.box(
    60, 704, 174, 100, "投递和重放",
    "三次失败后\n从死信重放", role="lav",
)
desktop = diagram.box(
    286, 704, 174, 100, "核对同步",
    "重连同步备注\n可查回执审计", role="mint",
)

diagram.edge(ingest, citations, src="R", dst="L")
diagram.edge(approval, replay, src="R", dst="L")
diagram.edge(delivery, desktop, src="R", dst="L")

diagram.box(
    40, 860, 440, 148, "按标识串联证据",
    "runId 查运行 · eventId 查企业回执\nrequestId 查单次请求\n入口采样只代表本次检查", role="note",
    align="left", extra="spacingLeft=18;",
)

diagram.save(str(name.with_suffix(".drawio")))
diagram.export(
    str(name.with_suffix(".drawio")),
    str(name.with_suffix(".png")),
    scale=diagram.scale_for(4200),
)
