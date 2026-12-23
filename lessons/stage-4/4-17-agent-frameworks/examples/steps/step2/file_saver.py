"""把内存检查点存进文件，只用来说明重启恢复的原理。正式环境用数据库的检查点包。"""

import os
import pickle
import threading
from collections.abc import Sequence
from pathlib import Path
from typing import Any

from langchain_core.runnables import RunnableConfig
from langgraph.checkpoint.base import ChannelVersions, Checkpoint, CheckpointMetadata
from langgraph.checkpoint.memory import InMemorySaver

TABLES = ("storage", "writes", "blobs", "transcripts", "transcript_entries")


# region file-saver
class FileSaver(InMemorySaver):
    """每次写入检查点之后，把整份数据写进文件；创建时从文件读回来。"""

    def __init__(self, path: Path) -> None:
        super().__init__()
        self.path, self.lock = path, threading.Lock()
        if path.exists():
            # pickle 能执行任意代码，只读自己写的文件
            tables = pickle.loads(path.read_bytes())
            for thread_id, namespaces in tables.pop("storage").items():
                self.storage[thread_id].update(namespaces)
            for name, rows in tables.items():
                getattr(self, name).update(rows)

    def save(self) -> None:
        tables: dict[str, Any] = {name: dict(getattr(self, name)) for name in TABLES}
        tables["storage"] = {key: dict(value) for key, value in self.storage.items()}
        temporary = self.path.with_suffix(".tmp")
        temporary.write_bytes(pickle.dumps(tables))
        os.replace(temporary, self.path)  # 整个替换，不会留下写了一半的文件

    # endregion file-saver

    # region put
    # 框架在几个线程里调用这两个方法，所以要加锁
    def put(
        self,
        config: RunnableConfig,
        checkpoint: Checkpoint,
        metadata: CheckpointMetadata,
        new_versions: ChannelVersions,
    ) -> RunnableConfig:
        with self.lock:
            saved = super().put(config, checkpoint, metadata, new_versions)
            self.save()
            return saved

    def put_writes(
        self,
        config: RunnableConfig,
        writes: Sequence[tuple[str, Any]],
        task_id: str,
        task_path: str = "",
    ) -> None:
        with self.lock:
            super().put_writes(config, writes, task_id, task_path)
            self.save()


# endregion put
