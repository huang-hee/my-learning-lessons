"""模拟模型服务：在子进程里运行仓库的 packages/mock-llm，和 Node 判题、契约测试用的是同一份。

场景（在用户消息里写 [[scenario:名称]]）和测试辅助接口（/_mock/active、/_mock/requests）
见 packages/mock-llm。
"""

from types import TracebackType
from typing import Self

from lesson_kit._errors import LessonKitError, explain
from lesson_kit._node import NodeChild
from lesson_kit._repo import repo_root

READY_TIMEOUT = 20.0

# 在 Node 里启动模拟模型：端口由系统分配，第一行输出地址；
# 标准输入关闭（判题进程不在了）或收到信号时关闭
_RUNNER = """
const { startMockLlm } = await import(process.argv[1]);
const server = await startMockLlm({ port: 0 });
process.stdout.write(JSON.stringify({ url: server.url, baseUrl: server.baseUrl }) + '\\n');
let closing = false;
const close = () => {
  if (closing) return;
  closing = true;
  setTimeout(() => process.exit(0), 3000).unref();
  server.close().finally(() => process.exit(0));
};
process.stdin.on('end', close);
process.stdin.on('error', close);
process.stdin.resume();
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, close);
"""


class MockLlm:
    """start_mock_llm 返回的模拟模型服务，用 with 时退出块就 stop()。"""

    def __init__(self) -> None:
        entry = repo_root() / "packages" / "mock-llm" / "src" / "index.ts"
        self._child = NodeChild(["--input-type=module", "-e", _RUNNER, entry.as_uri()])
        first = self._child.first_line(READY_TIMEOUT)
        if first is None or "baseUrl" not in first:
            self._child.stop()
            raise LessonKitError(
                explain(
                    "模拟模型服务没能启动",
                    expected=f"{READY_TIMEOUT:g} 秒内就绪",
                    actual=self._child.stderr_tail[-300:] or "没有输出就退出了",
                )
            )
        # 如 http://127.0.0.1:52341
        self.url: str = first["url"]
        # 兼容 OpenAI 的接口前缀，如 http://127.0.0.1:52341/v1，可直接作为 LLM_BASE_URL
        self.base_url: str = first["baseUrl"]
        self.pid = self._child.pid

    def stop(self) -> None:
        """关闭服务；可以重复调用。"""
        self._child.stop()

    def __enter__(self) -> Self:
        return self

    def __exit__(
        self,
        kind: type[BaseException] | None,
        error: BaseException | None,
        traceback: TracebackType | None,
    ) -> None:
        self.stop()


def start_mock_llm() -> MockLlm:
    """起一个模拟模型服务（每次一个独立实例、独立端口），返回时已经就绪。"""
    return MockLlm()
