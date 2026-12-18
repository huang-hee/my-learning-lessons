"""绘制知识库问答流程。DIAGRAM_KIT_SCRIPTS 指向 drawio_kit 所在目录。"""

import os
import sys
from pathlib import Path

sys.path.insert(0, os.environ.get("DIAGRAM_KIT_SCRIPTS", os.environ.get("PYTHONPATH", "")))
from drawio_kit import TOKENS, Diagram  # noqa: E402

TOKENS.update(node_size=18, sub_size=15)
d = Diagram("一条问答怎样找到出处", "先限定知识库和文档版本，再决定是否摘录", scheme="macaron")

d.band(40, 120, 580, 160, "访问范围", None, label_w=108)
identity = d.box(175, 132, 220, 52, "验证调用者", "从请求头识别身份", role="lav")
scope = d.box(175, 211, 220, 52, "读取当前版", "只读有权限的知识库", role="lav")
d.edge(identity, scope, src="B", dst="T")

d.band(40, 300, 580, 198, "资料处理", None, label_w=108)
split = d.box(175, 311, 220, 52, "段落切分", "保存章节和原文偏移", role="lav")
rank = d.box(175, 389, 220, 52, "名次融合", "合并字面与主题候选", role="lav")
d.edge(scope, split, src="B", dst="T")
d.edge(split, rank, src="B", dst="T")

d.band(40, 519, 580, 222, "回答输出", None, label_w=108)
test = d.box(175, 531, 220, 90, "唯一证据？", role="apricot", shape="diamond")
answer = d.box(175, 653, 220, 64, "原文摘录", "返回版本、章节、偏移", role="key")
refusal = d.box(452, 547, 152, 58, "拒答", "无依据或歧义", role="bad")
d.edge(rank, test, src="B", dst="T")
d.edge(test, answer, "是", src="B", dst="T")
d.edge(test, refusal, "否", src="R", dst="L")

end = d.panel(40, 761, 580, "引用定位", ["按文档 ID 和版本读取原文，再用偏移定位摘录。"])
d.legend(40, end + 15, [("lav", "处理"), ("apricot", "判断"), ("key", "回答"), ("bad", "拒答")])
d.footer(40, end + 49, "读图：沿实线向下，证据不唯一时从右边出口离开。")

path = Path(__file__).with_suffix(".drawio")
d.save(str(path))
d.export(str(path), str(path.with_suffix(".png")), scale=d.scale_for(4000))
