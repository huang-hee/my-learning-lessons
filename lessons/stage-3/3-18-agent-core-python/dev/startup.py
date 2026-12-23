"""按 `python -m agent_core` 启动服务，过了指定的秒数，把每个线程当时停在哪一行写到标准错误。

服务照常运行；启动时卡住的服务要靠它才知道卡在哪里。
PYTHONPATH 指向服务目录。用法：python startup.py <秒数>
"""

import faulthandler
import runpy
import sys

faulthandler.dump_traceback_later(float(sys.argv[1]))
runpy.run_module("agent_core", run_name="__main__", alter_sys=True)
