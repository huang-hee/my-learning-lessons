"""工作台桌面端从页面到本机能力的调用。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=19, sub_size=16, edge_label_size=15, footer_size=15)
name = Path(__file__).with_name("desktop-flow")
diagram = Diagram("工作台的本机调用", "同一份 React 页面通过 Tauri 命令进入 Rust", scheme="macaron")

web = diagram.box(260, 110, 270, 82, "5.18 工作台", "会话、审批、原文与回放", role="lav")
ipc = diagram.box(260, 270, 270, 82, "Tauri 命令", "main 窗口的能力清单", role="key")
core = diagram.box(260, 430, 270, 82, "Rust 工作台核心", "三段制度身份 · 审批编号", role="mint")
policy = diagram.box(60, 620, 190, 82, "离线制度", "库 · 文档 · 版本", role="mint")
disk = diagram.box(300, 620, 190, 82, "本地报告", "应用数据目录", role="mint")
notice = diagram.box(540, 620, 190, 82, "系统通知", "仅在落盘后提交", role="mint")

diagram.edge(web, ipc, "提问／批准", src="B", dst="T")
diagram.edge(ipc, core, "检查后调用", src="B", dst="T")
diagram.edge(core, policy, "读取原文", src="L", dst="T", points=[(155, 471)])
diagram.edge(core, disk, "保存／重开", src="B", dst="T")
diagram.edge(core, notice, "保存成功", src="R", dst="T", points=[(635, 471)])
diagram.footer(45, 740, "读图：请求自上而下进入；保存成功才会触发右侧通知。")
diagram.save(str(name.with_suffix(".drawio")))
diagram.export(str(name.with_suffix(".drawio")), str(name.with_suffix(".png")), scale=diagram.scale_for(4000))
