import sys

from . import model

VIEWS = "examples.cycle_lazy.views"

print("导入 model 之后，views 加载了吗：", VIEWS in sys.modules)
print(model.render())
print("调用 render 之后：", VIEWS in sys.modules)
