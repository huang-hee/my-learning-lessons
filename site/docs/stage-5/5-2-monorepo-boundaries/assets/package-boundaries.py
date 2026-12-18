"""绘制差旅工作台的依赖方向。DIAGRAM_KIT_SCRIPTS 指向 drawio_kit。"""

import os
import sys
from pathlib import Path

sys.path.insert(0, os.environ.get("DIAGRAM_KIT_SCRIPTS", os.environ.get("PYTHONPATH", "")))
from drawio_kit import TOKENS, Diagram  # noqa: E402

TOKENS.update(node_size=20, sub_size=17)
d = Diagram("差旅工作台的包边界", "箭头指向被使用的包，构建按相反方向执行", scheme="macaron")
d.band(40, 120, 600, 250, "工作区", None, label_w=96)
desk = d.box(147, 136, 214, 63, "@desk/workbench", "生成通知", role="lav")
audit = d.box(396, 136, 214, 63, "@desk/audit", "维护审计标签", role="mint")
policy = d.box(147, 272, 214, 63, "@desk/policy", "公开 getPolicy()", role="key")
d.edge(desk, policy, "workspace:*", src="B", dst="T")

end = d.panel(
    40, 393, 600, "重建范围",
    ["政策有改动：先构建政策包，再生成通知。", "审计有改动：只重建审计包。"],
)
d.legend(40, end + 18, [("lav", "使用方"), ("key", "被依赖包"), ("mint", "独立包")])

path = Path(__file__).with_suffix(".drawio")
d.save(str(path))
d.export(str(path), str(path.with_suffix(".png")), scale=d.scale_for(4000))
