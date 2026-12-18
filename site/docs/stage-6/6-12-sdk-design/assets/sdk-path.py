"""SDK 请求与结果图。使用 diagram-kit 的 drawio_kit 导出图源和 PNG。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=21, sub_size=17, edge_label_size=16)
name = Path(__file__).with_suffix("")
diagram = Diagram("一个请求，三种调用结果", "工作台知识库 SDK 的公开边界", scheme="macaron")
caller = diagram.box(150, 118, 420, 72, "外部 Node 项目", "包入口与类型声明", role="ext")
sdk = diagram.box(150, 242, 420, 82, "KnowledgeClient", "ask 或 document，接收 AbortSignal", role="key")
http = diagram.box(150, 382, 420, 78, "4.20 知识库服务", "HTTP /v1，返回状态与 JSON", role="peach")
decode = diagram.box(150, 518, 420, 78, "SDK 检查状态和响应结构", "绑定知识库，核对原文版号", role="lav")

diagram.edge(caller, sdk, "公开方法", src="B", dst="T")
diagram.edge(sdk, http, "请求 + 身份", src="B", dst="T")
diagram.edge(http, decode, "响应", src="B", dst="T")

for left, title, detail, role in [
    (16, "有数据", "回答或指定版原文", "key"),
    (254, "拒答", "refused 与原因", "lav"),
    (492, "请求失败", "SdkError 与 code", "peach"),
]:
    item = diagram.box(left, 665, 210, 68, title, detail, role=role)
    diagram.edge(decode, item, src="B", dst="T")

diagram.save(str(name.with_suffix(".drawio")))
diagram.export(str(name.with_suffix(".drawio")), str(name.with_suffix(".png")), scale=diagram.scale_for(4000))
