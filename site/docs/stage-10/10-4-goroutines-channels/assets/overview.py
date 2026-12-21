#!/usr/bin/env python3
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, "/Users/huanghe/.agents/skills/diagram-kit/scripts")
from drawio_kit import Diagram

MIN_SIDE = int(os.environ.get("DIAGRAM_MIN_SIDE", 4000))

d = Diagram("并发抓取器的生命周期", "调度器投递任务，worker 发送结果，收集器按输入下标写回")
dispatcher = d.box(70, 170, 240, 80, "调度器", "按输入下标投递任务", role="peach")
workers = d.box(400, 90, 250, 80, "goroutine × N", "执行 worker", role="key")
channel = d.box(760, 170, 250, 80, "结果 channel", "传递下标和结果", role="mint")
collector = d.box(1120, 170, 250, 80, "收集器", "按下标写回并等待", role="ext")
cancel = d.box(760, 330, 250, 80, "context.Done", "取消投递并退出 worker", role="soft")
d.edge(dispatcher, workers, "启动", src="R", dst="L")
d.edge(workers, channel, "发送结果", src="R", dst="L")
d.edge(channel, collector, "按位置收集", src="R", dst="L")
d.edge(cancel, workers, "取消信号", src="L", dst="B")
y = d.panel(70, 500, 620, "结果路径", ["结果带有原始输入下标", "收集器按下标写回结果切片", "等待所有 worker 完成"])
d.panel(760, 500, 610, "取消路径", ["调度器停止继续投递", "worker 监听 context.Done", "收集器仍需等待已启动的 worker"], kind="soft", h=y - 500)
d.legend(70, y + 24, [("peach", "调度"), ("key", "worker"), ("mint", "channel"), ("ext", "收集")])
d.footer(70, y + 56, "读图：并发只改变执行顺序，结果仍按输入位置对齐，取消路径必须可达。")
name = os.path.join(HERE, "overview")
d.save(name + ".drawio")
d.export(name + ".drawio", name + ".png", scale=d.scale_for(MIN_SIDE))
