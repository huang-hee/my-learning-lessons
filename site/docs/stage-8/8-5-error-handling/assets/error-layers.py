"""差旅核对工具中，从底层错误到命令行处理的两条路径。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=18, sub_size=15, label_size=15)

output = Path(__file__).with_suffix("")
diagram = Diagram("错误怎样走到命令行", "左列是晚数格式错误，右列是制度文件缺失", scheme="macaron")

for y, label in [(106, "标准库"), (266, "来源层"), (426, "核对层"), (586, "命令行")]:
    diagram.band(40, y, 640, 110, label, label_w=98)

number = diagram.box(156, 126, 220, 70, "ParseIntError", "晚数「两晚」无法解析", role="ext")
io_error = diagram.box(426, 126, 220, 70, "io::Error", "制度文件找不到", role="ext")
input_error = diagram.box(156, 286, 220, 70, "InputError", "NightsNumber", role="lav")
policy_error = diagram.box(426, 286, 220, 70, "PolicyError", "Read 保留路径", role="lav")
input_check = diagram.box(156, 446, 220, 70, "CheckError::Input", "申请输入有误", role="lav")
policy_check = diagram.box(426, 446, 220, 70, "CheckError::Policy", "制度读取失败", role="lav")
input_exit = diagram.box(156, 606, 220, 70, "请修改晚数", "标准错误 · 退出码 2", role="peach")
policy_exit = diagram.box(426, 606, 220, 70, "请检查制度文件", "标准错误 · 退出码 1", role="peach")

for origin, wrapper in [(number, input_error), (io_error, policy_error)]:
    diagram.edge(origin, wrapper, "map_err", src="B", dst="T")
for origin, wrapper in [(input_error, input_check), (policy_error, policy_check)]:
    diagram.edge(origin, wrapper, "? 调用 From", src="B", dst="T")
for origin, action in [(input_check, input_exit), (policy_check, policy_exit)]:
    diagram.edge(origin, action, "match", src="B", dst="T")

diagram.legend(40, 724, [("ext", "底层错误"), ("lav", "自定义错误"), ("peach", "退出行为")])
diagram.footer(40, 760, "读图：向下追踪包装，诊断时可反向用 source() 查看原因。", w=640)
diagram.save(str(output.with_suffix(".drawio")))
diagram.export(
    str(output.with_suffix(".drawio")),
    str(output.with_suffix(".png")),
    scale=diagram.scale_for(4000),
)
