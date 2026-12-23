"""用 drawio_kit 生成一次读文件请求经过的两个进程。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=19, sub_size=16, edge_label_size=16, band_size=17)
output = Path(__file__).with_suffix("")
d = Diagram("一次读文件请求经过哪里", "页面只有编号和相对路径，真实路径不离开主进程", scheme="macaron")

d.group(32, 106, 816, 160, "渲染进程（没有 Node，被系统沙箱限制）")
page = d.box(56, 160, 300, 84, "页面上下文", "React、useDesk、readPolicy", role="lav")
bridge = d.box(524, 160, 300, 84, "预加载上下文", "只交出 platform 的五个方法", role="lav")
d.edge(page, bridge, "readText(编号, 路径)", src="RT", dst="LT")
d.edge(bridge, page, "文字或错误码", src="LB", dst="RB", dashed=True)

d.group(32, 356, 816, 290, "主进程（有完整的 Node 和系统权限）")
ipc = d.box(524, 412, 300, 84, "registerPlatform", "先认发送方，再查参数", role="peach")
policy = d.box(524, 540, 300, 84, "policy.locate", "编号 + 相对路径 → 真实路径", role="peach")
files = d.box(56, 540, 300, 84, "files.readText", "大小、类型、编码", role="mint")
disk = d.box(56, 412, 300, 84, "用户授权的文件夹", "在系统选择框里选中", role="ext")

d.edge(bridge, ipc, "invoke\nplatform:read-text", src="BR", dst="TR")
d.edge(ipc, bridge, "{ ok, text } 或\n{ ok, code }", src="TL", dst="BL", dashed=True)
d.edge(ipc, policy, src="B", dst="T")
d.edge(policy, files, "真实路径", src="L", dst="R")
d.edge(files, disk, src="T", dst="B")

d.legend(32, 670, [("edge", "请求"), ("edge-dashed", "结果")])
d.footer(32, 706, "读图：两组方框之间只有一条通道，权限检查全部在下面这一侧。")

source = str(output.with_suffix(".drawio"))
d.save(source)
d.export(source, str(output.with_suffix(".png")), scale=d.scale_for(4000))
