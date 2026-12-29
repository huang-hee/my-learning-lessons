"""两个会话同时提问，停止后重问，旧答复晚到。"""

from pathlib import Path

from drawio_kit import Diagram

name = Path(__file__).with_name("late-reply")
d = Diagram("答复按任务认领，不按先后认领", "A、C 是差旅会话的两次任务，B 是高铁会话的", scheme="macaron")
s = d.seq(
    [("page", "页面", None, "lav"), ("engine", "RunEngine", None, "key"), ("kb", "知识库", None, "ext")],
    x0=40, y0=110, gap=230, head_w=140, head_h=44,
)
s.msg("page", "engine", "差旅会话提问")
s.msg("engine", "kb", "任务 A")
s.msg("page", "engine", "切到高铁会话，提问")
s.msg("engine", "kb", "任务 B")
s.msg("kb", "engine", "B 的答复", kind="ret")
s.note("page", "engine", "写进高铁会话。差旅会话仍在核对中", kind="ok", pad=60)
s.msg("page", "engine", "切回差旅会话，停止 A")
s.msg("engine", "kb", "取消 A（知识库可能不理会）", kind="async")
s.msg("page", "engine", "重新提问")
s.msg("engine", "kb", "任务 C")
s.msg("kb", "engine", "A 的答复，来晚了", kind="fail")
s.note("page", "engine", "A 已经停止，丢掉", kind="bad", pad=60)
s.msg("kb", "engine", "C 的答复", kind="ret")
s.note("page", "engine", "写进差旅会话，等人确认", kind="ok", pad=60)
s.finish()
d.save(str(name.with_suffix(".drawio")))
d.export(str(name.with_suffix(".drawio")), str(name.with_suffix(".png")), scale=d.scale_for(4000))
