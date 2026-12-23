"""改一个包以后，哪些任务重跑、哪些命中。DIAGRAM_KIT_SCRIPTS 指向 drawio_kit 所在目录。"""

import os
import sys
from pathlib import Path

sys.path.insert(0, os.environ.get("DIAGRAM_KIT_SCRIPTS", os.environ.get("PYTHONPATH", "")))
from drawio_kit import TOKENS, Diagram  # noqa: E402

TOKENS.update(title_size=25, subtitle_size=16, node_size=17, sub_size=15)
d = Diagram("改动沿着依赖往上传", "箭头指向被使用的包，指纹的变化逆着箭头走", scheme="macaron")


def scene(x, title, rerun):
    """画一遍同样的依赖图，rerun 里的包重跑，其余命中"""
    d.group(x, 110, 350, 456, title, label_size=17)

    def node(name, dx, y, w):
        hit = name not in rerun
        return d.box(x + dx, y, w, 64, name, "命中" if hit else "重跑", role="mint" if hit else "peach")

    app = node("app", 113, 152, 124)
    feature = node("功能模块", 113, 254, 124)
    low = [node("projection", 12, 370, 104), node("gateway", 123, 370, 104), node("ui", 234, 370, 104)]
    contracts = node("contracts", 70, 480, 104)
    d.edge(app, feature, src="B", dst="T")
    for box, exit_x in zip(low, (0.2, 0.5, 0.8)):
        d.edge(feature, box, src=(exit_x, 1), dst="T")
    d.edge(low[0], contracts, src="B", dst=(0.2, 0))
    d.edge(low[1], contracts, src="B", dst=(0.8, 0))


scene(30, "只改 ui", {"app", "功能模块", "ui"})
scene(400, "改 contracts", {"app", "功能模块", "projection", "gateway", "contracts"})
d.legend(30, 588, [("peach", "重跑"), ("mint", "命中，直接用上次的产物")])

name = Path(__file__).with_suffix("")
d.save(str(name.with_suffix(".drawio")))
d.export(str(name.with_suffix(".drawio")), str(name.with_suffix(".png")), scale=d.scale_for(4000))
