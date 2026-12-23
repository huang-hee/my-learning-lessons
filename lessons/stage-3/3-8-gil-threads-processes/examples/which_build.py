"""当前解释器是不是自由线程构建，GIL 有没有启用。"""

import sys
import sysconfig

# region check
print("版本：", sys.version.split(" [")[0])
print("自由线程构建：", sysconfig.get_config_var("Py_GIL_DISABLED") == 1)
if sys.version_info >= (3, 13):  # 3.12 没有这个函数，GIL 一直启用
    print("GIL 已启用：", sys._is_gil_enabled())
# endregion check
