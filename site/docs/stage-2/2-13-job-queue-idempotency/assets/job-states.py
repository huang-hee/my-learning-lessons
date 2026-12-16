"""配图：任务的状态迁移。入队、被领走、完成、失败重试、租约到期、进死信。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os

from lesson_style import SMALL, LessonDiagram, export

NAME = os.path.join(os.path.dirname(os.path.abspath(__file__)), "job-states")

d = LessonDiagram("任务的状态", "jobs 表的 status 列；每个箭头是一条 update，条件里写着「从哪个状态来」", scheme="macaron")

W, H = 180, 110
queued = d.box(40, 240, W, H, "queued", sub="排队中，到点能领", role="lav")
running = d.box(560, 240, W, H, "running", sub="被领走，带着租约", role="mint")
done = d.box(920, 110, W, H, "done", sub="完成", role="soft")
dead = d.box(920, 400, W, H, "dead", sub="死信：保留 last_error", role="bad")

d.text(40, 140, W, 30, "enqueue", size=16, bold=True, align="center")
d.line(130, 172, 130, 238, arrow="block")
# queued 和 running 之间两条箭头上下拉开，标签放在箭头外侧：claim 的在上、放回的在下
d.edge(queued, running, src=(1, 0.2), dst=(0, 0.2))
d.text(220, 186, 340, 46, "claim：attempts + 1\n发新令牌，租约 = 现在 + 30 秒", size=SMALL, align="center", valign="bottom")
d.edge(running, queued, src=(0, 0.8), dst=(1, 0.8))
d.text(220, 336, 340, 46, "fail，还有次数：run_at = 现在 + 退避\n租约到期，还有次数：直接放回", size=SMALL, align="center", valign="top")
d.edge(running, done, "complete（令牌对得上）", src=(1, 0.25), dst=(0, 0.5), points=[(830, 267), (830, 165)])
d.edge(running, dead, "fail 或租约到期，\n次数用完", src=(1, 0.75), dst=(0, 0.5), points=[(830, 322), (830, 455)])
d.panel(40, 560, 520, "running 期间", ["extend：令牌对得上就把租约延长到「现在 + 30 秒」", "令牌对不上（租约到期、被别人领走）：complete、extend、fail 都改 0 行"], kind="note")
d.footer(40, 700, "读图：只有 running 会离开数据库的掌控；租约到期是数据库唯一能发现「消费者已经死了」的办法。", w=1060)
export(d, NAME)
