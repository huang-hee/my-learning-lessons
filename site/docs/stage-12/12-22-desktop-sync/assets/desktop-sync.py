"""离线核对备注的版本冲突。将 diagram-kit 的 scripts 目录加入 PYTHONPATH 后运行。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(title_size=34, subtitle_size=22, node_size=28, sub_size=24, edge_width=2)
name = Path(__file__).with_suffix("")
diagram = Diagram(
    "离线备注遇到版本冲突",
    "上海住宿超标复核 · WO-1001 ↔ INC-123",
    scheme="macaron",
)

offline = diagram.box(
    40, 120, 440, 116, "离线保存核对备注",
    "以 v1 为基线，生成幂等键\n草稿「报销单已对齐」", role="lav",
)
remote = diagram.box(
    40, 276, 440, 116, "另一设备写入云端",
    "基线匹配，从 v1 写到 v2\n云端「审批号 A-18」", role="lav",
)
sync = diagram.box(
    40, 432, 440, 116, "恢复联网，发送待发操作",
    "携带原键和原基线 v1\nCAS 拒绝旧基线，返回 409", role="bad",
)
compare = diagram.box(
    40, 588, 440, 94, "读取云端 v2 并比较",
    "同时保留草稿与冲突云端内容", role="key",
)
accept = diagram.box(
    40, 744, 210, 116, "保留云端",
    "采用云端 v2\n清除待发操作", role="ok",
)
merge = diagram.box(
    270, 744, 210, 116, "合并后提交",
    "新键、基线 v2\n成功后到 v3", role="ok",
)

diagram.edge(offline, remote, src="B", dst="T")
diagram.edge(remote, sync, src="B", dst="T")
diagram.edge(sync, compare, src="B", dst="T")
diagram.edge(compare, accept, src=(105 / 440, 1), dst="T")
diagram.edge(compare, merge, src=(335 / 440, 1), dst="T")

diagram.box(
    40, 900, 440, 112, "版本与审计",
    "云端再更新，就再次比较版本\n核对备注有自己的写入审计", role="note",
    align="left", extra="spacingLeft=18;",
)

diagram.save(str(name.with_suffix(".drawio")))
diagram.export(
    str(name.with_suffix(".drawio")),
    str(name.with_suffix(".png")),
    scale=diagram.scale_for(4200),
)
