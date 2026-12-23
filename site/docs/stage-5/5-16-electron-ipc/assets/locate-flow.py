"""用 drawio_kit 生成 policy.locate 的检查顺序，以及每一步挡住的写法。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=19, sub_size=16, edge_label_size=16)
output = Path(__file__).with_suffix("")
d = Diagram("policy.locate 的四步检查", "左边是检查顺序，右边是在这一步被拒绝的写法", scheme="macaron")

steps = [
    ("按编号找授权目录", "grants.get、identityOf", "已撤销的编号　改了名的目录", "FOLDER_NOT_GRANTED"),
    ("把路径拆成一段一段", "toSegments(path)", "..　/etc/hosts　C:\\x　NUL", "PATH_REJECTED"),
    ("解开所有符号链接", "realPathOf(…)", "指向空处的链接", "PATH_REJECTED"),
    ("核对真实路径", "assertAllowed(root, target)", "链接通到外面　.git　.husky", "PATH_REJECTED"),
]
previous = None
y = 112
for title, code, attack, error in steps:
    step = d.box(32, y, 340, 82, title, code, role="lav")
    blocked = d.box(500, y, 380, 82, attack, error, role="bad", sub_color="#33384A")
    d.edge(step, blocked, "拒绝", src="R", dst="L", dashed=True)
    if previous:
        d.edge(previous, step, src="B", dst="T")
    previous = step
    y += 116
done = d.box(32, y, 340, 82, "交给 fs", "真实路径，只在主进程里用", role="ok")
d.edge(previous, done, src="B", dst="T")
d.box(500, y, 380, 82, "这里看不出来", "硬链接、检查之后才换掉的文件", role="note")
d.footer(32, y + 104, "读图：第二步只看文字，第四步看磁盘上到底是什么，两步都不能省。黄框里的留给 openUnchanged。")

source = str(output.with_suffix(".drawio"))
d.save(source)
d.export(source, str(output.with_suffix(".png")), scale=d.scale_for(4000))
