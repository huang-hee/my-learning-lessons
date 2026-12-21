#!/usr/bin/env python3
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, "/Users/huanghe/.agents/skills/diagram-kit/scripts")
from drawio_kit import Diagram

MIN_SIDE = int(os.environ.get("DIAGRAM_MIN_SIDE", 4000))

d = Diagram("任务执行器的控制流", "父取消控制整批任务，信号量限制并发，派生 context 控制单任务超时")
request = d.box(70, 180, 230, 70, "调用方", "任务列表 + 父 context", role="peach")
runner = d.box(390, 180, 230, 70, "Runner.Run", "按输入下标保存结果", role="key")
semaphore = d.box(720, 80, 220, 70, "信号量", "限制并发数", role="mint")
worker = d.box(720, 280, 220, 70, "任务函数", "收到派生 context", role="mint")
result = d.box(1060, 180, 230, 70, "结果与日志", "值 / 错误 / 事件", role="ext")
d.edge(request, runner, "调用", src="R", dst="L")
d.edge(runner, semaphore, "取得令牌", src="R", dst="L")
d.edge(runner, worker, "启动或取消", src="R", dst="L")
d.edge(semaphore, result, "释放令牌", src="R", dst="L")
d.edge(worker, result, "完成 / 超时 / 取消", src="R", dst="L")
y = d.panel(70, 440, 610, "并发边界", ["启动前取得信号量令牌", "成功、失败、取消都释放令牌", "排队时也监听父 context"])
d.panel(730, 440, 560, "结果边界", ["结果写回原任务下标", "单任务超时返回 DeadlineExceeded", "日志由回调交给调用方"], kind="soft", h=y - 440)
d.legend(70, y + 24, [("peach", "调用方"), ("key", "执行器"), ("mint", "控制点"), ("ext", "输出")])
d.footer(70, y + 56, "读图：执行器集中控制资源边界，任务函数负责响应 context 并释放自己的资源。")
d.save(os.path.join(HERE, "task-runner-flow.drawio"))
d.export(os.path.join(HERE, "task-runner-flow.drawio"), os.path.join(HERE, "task-runner-flow.png"), scale=d.scale_for(MIN_SIDE))
