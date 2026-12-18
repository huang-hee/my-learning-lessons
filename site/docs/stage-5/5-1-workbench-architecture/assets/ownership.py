"""工作台的状态归属和读请求。依赖 diagram-kit 与 draw.io CLI。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(title_size=25, subtitle_size=16, node_size=20, sub_size=16, edge_label_size=16)
d = Diagram("刷新任务详情时，哪些信息要重新取", "页面沿箭头读取，服务保存事实，面板保留显示偏好", scheme="macaron")
d.group(25, 107, 600, 248, "浏览器", label_size=17)
route = d.box(57, 165, 224, 72, "路由", "当前任务编号", role="peach")
panel = d.box(369, 165, 224, 72, "详情面板", "哪些步骤已展开", role="peach")
run = d.box(57, 271, 224, 63, "任务记录", "按账号和任务隔离", role="peach")
source = d.box(369, 271, 224, 63, "原文查看器", "按引用定位版本", role="peach")
d.group(25, 407, 600, 173, "服务端", label_size=17)
agent = d.box(57, 464, 224, 83, "Agent 服务", "任务状态与事件", role="lav")
kb = d.box(369, 464, 224, 83, "知识库", "指定版本的文档", role="lav")
d.edge(panel, route, "读编号", src="L", dst="R")
d.edge(route, run, src="B", dst="T")
d.edge(panel, source, src="B", dst="T")
d.edge(run, agent, "按序号读事件", src="B", dst="T")
d.edge(source, kb, "按版本读原文", src="B", dst="T")
d.text(43, 600, 580, 44, "切换任务时换一份记录。折叠步骤不会改写服务端任务状态。", size=16)
name = Path(__file__).with_suffix("")
d.save(str(name.with_suffix(".drawio")))
d.export(str(name.with_suffix(".drawio")), str(name.with_suffix(".png")), scale=d.scale_for(4000))
