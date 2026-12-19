"""从 WebView 到 Rust 的差旅制度读取命令。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=21, sub_size=17, edge_label_size=15)

name = Path(__file__).with_suffix("")
d = Diagram(
    "桌面页面怎样读取差旅制度",
    "请求交给 Rust 进程，原文或错误码回到同一个 Promise",
    scheme="macaron",
)

d.group(38, 113, 624, 126, "系统 WebView")
page = d.box(210, 157, 280, 62, "差旅制度页面", "提交库、文档、版本", role="key")

d.group(38, 318, 624, 292, "Tauri · Rust 核心进程")
acl = d.box(210, 370, 280, 70, "窗口能力配置", "main 允许 read_policy", role="lav")
command = d.box(210, 507, 280, 76, "读取制度命令", "白名单与文件边界检查", role="peach")
files = d.box(210, 686, 280, 70, "临时样本目录", "固定的 v1 / v2 文件", role="ext")

d.edge(page, acl, "invoke", src="B", dst="T")
d.edge(acl, command, "允许调用", src="B", dst="T")
d.edge(command, files, "仅读取登记样本", src="B", dst="T")
d.edge(
    command,
    page,
    "原文或错误码",
    src="R",
    dst="R",
    points=[(591, 545), (591, 188)],
    dashed=True,
)

d.footer(38, 801, "能力配置判断谁能调，Rust 命令判断请求能读哪份文件。")
d.save(str(name.with_suffix(".drawio")))
d.export(str(name.with_suffix(".drawio")), str(name.with_suffix(".png")), scale=d.scale_for(4000))
