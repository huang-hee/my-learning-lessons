"""子进程：尝试给同一个数据文件加锁，把结果打到标准输出，然后持有锁一段时间。"""

import sys
import time

from agent_core.db.instance_lock import InstanceLockError, hold_instance_lock

db_path, hold_ms = sys.argv[1], int(sys.argv[2])
try:
    with hold_instance_lock(db_path):
        print("locked", flush=True)
        time.sleep(hold_ms / 1000)
except InstanceLockError as error:
    print(f"refused:{str(error).splitlines()[0]}", flush=True)
