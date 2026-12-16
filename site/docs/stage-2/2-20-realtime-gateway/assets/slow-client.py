"""配图：订阅按自己的序号从任务缓存里取事件。快的跟在最后，积压超过上限的暂停，落到缓存外面的被要求重新订阅。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from lesson_style import SMALL, LessonDiagram, export  # noqa: E402

NAME = os.path.join(os.path.dirname(os.path.abspath(__file__)), "slow-client")

d = LessonDiagram("慢客户端：按序号来取，落后太多就重新订阅", "同一个任务的三个订阅，各自停在不同的序号上", scheme="macaron")

X0, Y0, CW, CH = 60, 170, 66, 54
seqs = list(range(25, 38))
FIRST = 29  # 缓存里最早的序号：25～28 已经被挤出去
for i, seq in enumerate(seqs):
    role = "ext" if seq < FIRST else "lav"
    d.box(X0 + i * CW, Y0, CW - 6, CH, str(seq), None, role=role)
d.text(X0, Y0 - 36, 300, 26, "已挤出缓存（25～28）", size=SMALL, color=d.t.muted)
d.text(X0 + 4 * CW, Y0 - 36, 560, 26, "RunFeed 的缓存：最近 RUN_BUFFER_SIZE 个事件（29～37）", size=SMALL)


def cursor(seq, y, title, sub, role, w=240):
    x = X0 + (seq - 25) * CW + (CW - 6) / 2
    box = d.box(max(X0, x - w / 2), y, w, 86, title, sub, role=role)
    d.line(x, y, x, Y0 + CH + 4, arrow="block")
    return box


cursor(37, 330, "快的订阅", "已发到 37\n追上了，等新事件", "ok", w=200)
cursor(32, 450, "积压中的订阅", "已发到 32：连接积压超过上限\n暂停，等写出去再从 33 取", "apricot")
cursor(27, 330, "落后太多的订阅", "要的 28 已被挤出\n发 resync_required，last_seq 27", "bad")

y = d.panel(
    60,
    570,
    860,
    "规则",
    [
        "每发一个事件前看连接的 bufferedAmount：超过 MAX_BUFFERED_BYTES 就暂停，事件留在缓存里，不在连接上排队。",
        "要的事件被挤出缓存：发 resync_required；客户端按 last_seq 重新订阅，补发同样遵守这条上限。",
        "暂停超过 SLOW_CLIENT_TIMEOUT_MS 还没写出去：以 4008 关闭；关闭握手超过 CLOSE_TIMEOUT_MS 就直接断开。",
    ],
)
d.legend(60, y + 24, [("lav", "缓存里的事件"), ("ext", "已挤出"), ("ok", "正常"), ("apricot", "暂停"), ("bad", "要重新订阅")])
d.footer(60, y + 60, "读图：上面一排是任务的事件序号；箭头指着每个订阅已经发到的位置。")

export(d, NAME)
