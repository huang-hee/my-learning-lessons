"""配图：一次请求的会话、事务和连接的边界。"""

from pathlib import Path

from drawio_kit import TOKENS, Diagram

TOKENS.update(node_size=18, sub_size=16)
path = Path(__file__).with_suffix("")
diagram = Diagram(
    "一次请求怎样使用数据库",
    "应用共享连接池，每个请求单独持有一个 AsyncSession",
    scheme="macaron",
)

x, left, middle, right = 36, 188, 389, 594
diagram.band(x, 112, 748, 106, "请求", None, label_w=130)
diagram.box(left, 132, 169, 65, "进入 request()", "创建会话")
diagram.box(middle, 132, 168, 65, "执行仓储方法", "同一个会话")
diagram.box(right, 132, 170, 65, "离开 request()", "关闭会话")
diagram.line(357, 165, 389, 165, arrow="block")
diagram.line(557, 165, 594, 165, arrow="block")

diagram.band(x, 235, 748, 104, "事务", None, label_w=130)
diagram.box(middle, 254, 168, 65, "首次执行 SQL", "开启数据库事务", role="peach")
diagram.box(right, 254, 170, 65, "正常提交", "抛错就回滚", role="peach")
diagram.line(473, 197, 473, 254, arrow="block")
diagram.line(557, 287, 594, 287, arrow="block")
diagram.line(679, 197, 679, 254, arrow="block")

diagram.band(x, 356, 748, 103, "池中连接", None, label_w=130)
diagram.box(middle, 375, 168, 65, "借出连接", "同一事务继续使用", role="mint")
diagram.box(right, 375, 170, 65, "归还连接", "供下一次请求借用", role="mint")
diagram.line(473, 319, 473, 375, arrow="block")
diagram.line(679, 319, 679, 375, arrow="block")
diagram.line(557, 407, 594, 407, arrow="block")

diagram.legend(x, 481, [("lav", "请求中的会话"), ("peach", "数据库事务"), ("mint", "连接池")])
diagram.footer(x, 521, "从左往右读。没有执行 SQL 的请求可以不借出数据库连接。", w=743)
diagram.save(str(path.with_suffix(".drawio")))
diagram.export(str(path.with_suffix(".drawio")), str(path.with_suffix(".png")), scale=diagram.scale_for(4000))
