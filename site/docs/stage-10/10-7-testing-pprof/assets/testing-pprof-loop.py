#!/usr/bin/env python3
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, "/Users/huanghe/.agents/skills/diagram-kit/scripts")
from drawio_kit import Diagram

MIN_SIDE = int(os.environ.get("DIAGRAM_MIN_SIDE", 4000))

d = Diagram("Go 测试与性能分析闭环", "先锁定行为，再测量趋势，最后用 profile 定位候选热点")
table = d.box(80, 190, 220, 70, "表驱动测试", "输入 / 边界 / 期望", role="peach")
bench = d.box(400, 190, 220, 70, "Benchmark", "重复测量趋势", role="key")
measure = d.box(720, 190, 220, 70, "汇总结果", "样本数 × 单次成本", role="mint")
profile = d.box(1040, 190, 220, 70, "CPU profile", "Start / Stop", role="ext")
pprof = d.box(1360, 190, 220, 70, "go tool pprof", "读取 gzip profile", role="key")
d.edge(table, bench, "行为通过", src="R", dst="L")
d.edge(bench, measure, "样本", src="R", dst="L")
d.edge(measure, profile, "选择候选", src="R", dst="L")
d.edge(profile, pprof, "cpu.prof", src="R", dst="L")
y = d.panel(80, 430, 700, "稳定断言", ["断言返回值和边界行为", "不要把某台机器的固定毫秒数写成验收标准", "profile 文件应存在且可被 pprof 读取"])
d.panel(850, 430, 730, "分析顺序", ["先确认结果正确", "再观察 benchmark 趋势", "最后结合调用次数和单次成本判断热点"], kind="soft", h=y - 430)
d.legend(80, y + 24, [("peach", "行为测试"), ("key", "测量工具"), ("mint", "汇总"), ("ext", "分析产物")])
d.footer(80, y + 56, "读图：性能数字取决于机器，测试应锁定行为和可重复的分析产物。")
d.save(os.path.join(HERE, "testing-pprof-loop.drawio"))
d.export(os.path.join(HERE, "testing-pprof-loop.drawio"), os.path.join(HERE, "testing-pprof-loop.png"), scale=d.scale_for(MIN_SIDE))
