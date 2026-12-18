"""差旅制度核对工作台的一次 IPC 往返。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=18, sub_size=15, edge_label_size=13)

name = Path(__file__).with_suffix("")
d = Diagram(
    "读取差旅制度的 IPC 路径",
    "页面传入文档 ID，主进程决定是否读取教学样本",
    scheme="macaron",
)

d.group(30, 106, 744, 172, "渲染进程")
renderer = d.box(55, 167, 225, 82, "React 页面", "显示原文和失败状态", role="key")
preload = d.box(520, 167, 225, 82, "隔离的 preload", "仅暴露 readPolicy", role="lav")
d.edge(renderer, preload, "readPolicy(id)", src="RT", dst="LT")
d.edge(preload, renderer, "结果或错误码", src="LB", dst="RB", dashed=True)

d.group(30, 384, 744, 174, "主进程")
main = d.box(520, 442, 225, 82, "policy:read", "核对窗口、框架与地址", role="peach")
local = d.box(55, 442, 225, 82, "教学样本文件", "匹配登记 ID 后读取", role="ext")

d.edge(preload, main, "invoke", src="BR", dst="TR")
d.edge(main, preload, "handle 返回值", src="TL", dst="BL", dashed=True)
d.edge(main, local, "已登记的路径", src="LT", dst="RT")
d.edge(local, main, "UTF-8 原文", src="RB", dst="LB", dashed=True)

d.legend(30, 589, [("edge", "请求＋校验"), ("edge-dashed", "结果返回")])
d.footer(30, 624, "窗口或文档校验失败时，直接返回错误码，文件读取不会发生。")

d.save(str(name.with_suffix(".drawio")))
d.export(str(name.with_suffix(".drawio")), str(name.with_suffix(".png")), scale=d.scale_for(4000))
