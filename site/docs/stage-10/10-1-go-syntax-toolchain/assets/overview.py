#!/usr/bin/env python3
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, "/Users/huanghe/.agents/skills/diagram-kit/scripts")
from drawio_kit import Diagram

MIN_SIDE = int(os.environ.get("DIAGRAM_MIN_SIDE", 4000))

d = Diagram("Go 小工具的稳定执行链路", "模块边界先固定，再编译运行，最后按稳定顺序生成报告")
module = d.box(70, 180, 220, 80, "go.mod", "模块边界", role="peach")
run = d.box(380, 180, 240, 80, "go run / go test", "编译、运行、验证", role="key")
data = d.box(710, 180, 240, 80, "切片 + Map", "保存和统计数据", role="mint")
report = d.box(1040, 180, 240, 80, "稳定报告", "先排序键再输出", role="ext")
d.edge(module, run, "模块加载", src="R", dst="L")
d.edge(run, data, "实现逻辑", src="R", dst="L")
d.edge(data, report, "排序输出", src="R", dst="L")
y = d.panel(70, 400, 560, "工具链边界", ["go.mod 声明模块路径", "go run 运行小工具", "go test 验证行为和边界"])
d.panel(710, 400, 570, "稳定输出", ["切片保留输入顺序", "Map 键先排序", "报告可以被测试和复盘复用"], kind="soft", h=y - 400)
d.legend(70, y + 24, [("peach", "模块"), ("key", "命令"), ("mint", "数据"), ("ext", "报告")])
d.footer(70, y + 56, "读图：稳定报告依赖明确的模块边界、可重复的命令和确定的输出顺序。")
name = os.path.join(HERE, "overview")
d.save(name + ".drawio")
d.export(name + ".drawio", name + ".png", scale=d.scale_for(MIN_SIDE))
