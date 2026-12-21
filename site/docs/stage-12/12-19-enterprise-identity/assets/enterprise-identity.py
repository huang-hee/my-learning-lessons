"""连接器的两类身份。将 diagram-kit 的 scripts 目录加入 PYTHONPATH 后运行。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(title_size=32, subtitle_size=22, node_size=27, sub_size=23, edge_label_size=22)
name = Path(__file__).with_suffix("")
diagram = Diagram(
    "连接器用哪张身份凭证？",
    "上海住宿超标复核 · WO-1001",
    scheme="macaron",
)

diagram.group(40, 115, 420, 410, "工作台身份决定可执行的动作", label_size=24)
identity = diagram.box(
    60, 165, 380, 108, "接收工作台可信身份", "tenantId / subjectId /\nworkspaceId",
)
authorize = diagram.box(
    60, 295, 380, 82, "Java 连接器检查授权", "核对动作授权和租户连接器配置",
)
existing = diagram.box(
    60, 425, 380, 82, "按身份和资源查已有映射", "同内容复用 · 内容有变则冲突",
)

diagram.group(40, 560, 420, 430, "首次创建使用应用身份", label_size=24)
token = diagram.box(
    60, 610, 380, 100, "向授权服务器换取令牌",
    "读取该租户的连接器凭据\n用客户端凭据换 access token", role="apricot",
)
request = diagram.box(
    60, 755, 380, 82, "调用企业工单接口", "携带应用 access token", role="mint",
)
mapping = diagram.box(
    60, 880, 380, 90, "保存内外工单映射", "WO-1001 ↔ INC-123（incidents）", role="mint",
)

diagram.edge(identity, authorize, src="B", dst="T")
diagram.edge(authorize, existing, src="B", dst="T")
diagram.edge(existing, token, "无映射", src=(0.9, 1), dst=(0.9, 0))
diagram.edge(token, request, src="B", dst="T")
diagram.edge(request, mapping, src="B", dst="T")

diagram.save(str(name.with_suffix(".drawio")))
diagram.export(
    str(name.with_suffix(".drawio")),
    str(name.with_suffix(".png")),
    scale=diagram.scale_for(4200),
)
