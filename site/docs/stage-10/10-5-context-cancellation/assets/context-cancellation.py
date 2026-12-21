#!/usr/bin/env python3
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, "/Users/huanghe/.agents/skills/diagram-kit/scripts")
from drawio_kit import Diagram

MIN_SIDE = int(os.environ.get("DIAGRAM_MIN_SIDE", 4000))

d = Diagram("context 取消传播", "父 context 把截止时间和取消信号传给每个工作，工作在退出前释放资源")
parent = d.box(80, 190, 230, 70, "父 context", "WithTimeout / WithCancel", role="peach")
pipeline = d.box(430, 190, 250, 70, "任务编排", "runTasks(ctx, tasks)", role="key")
worker_a = d.box(840, 100, 220, 70, "工作 A", "select timer / ctx.Done", role="mint")
worker_b = d.box(840, 280, 220, 70, "工作 B", "select timer / ctx.Done", role="mint")
result = d.box(1190, 190, 230, 70, "结果汇总", "成功值或取消错误", role="ext")
d.edge(parent, pipeline, "传入 ctx", src="R", dst="L")
d.edge(pipeline, worker_a, "派发", src="R", dst="L")
d.edge(pipeline, worker_b, "派发", src="R", dst="L")
d.edge(worker_a, result, "完成 / 取消", src="R", dst="L")
d.edge(worker_b, result, "完成 / 取消", src="R", dst="L")
y = d.panel(80, 440, 610, "退出路径", ["timer 到期：返回结果并停止 timer", "ctx.Done：返回 context.Canceled 或 context.DeadlineExceeded", "每个 goroutine 都必须有可达的退出分支"])
d.panel(730, 440, 690, "判题观察", ["正常任务返回大写值", "截止后及时返回取消错误", "取消后工作 goroutine 不继续占用资源"], kind="soft", h=y - 440)
d.legend(80, y + 24, [("peach", "控制信号"), ("key", "编排层"), ("mint", "可取消工作"), ("ext", "结果")])
d.footer(80, y + 56, "读图：ctx 只负责传播信号，具体函数仍要在阻塞点监听 Done 并完成清理。")
d.save(os.path.join(HERE, "context-cancellation.drawio"))
d.export(os.path.join(HERE, "context-cancellation.drawio"), os.path.join(HERE, "context-cancellation.png"), scale=d.scale_for(MIN_SIDE))
