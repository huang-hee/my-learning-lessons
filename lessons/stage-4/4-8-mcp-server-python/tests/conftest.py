import subprocess
import sys
from contextlib import suppress

import pytest
from mcp.client.stdio import get_default_environment

EMPTY_SERVER = (
    "import jwt; from mcp.server import MCPServer; MCPServer('空服务').run(transport='stdio')"
)


def pytest_sessionstart(session: pytest.Session) -> None:
    """先起停一次没有工具的服务，让 Python 编译好依赖，再开始判题。

    新装的依赖没有字节码，第一次启动服务要现场编译几百个文件，机器慢时要好几秒。
    判题进程自己导入依赖不会留下字节码：判题命令禁止它写。客户端启动服务时只传少数环境变量，
    服务会写，所以编译的时间都落在第一条起服务的要求上，占掉等服务回应的时间。
    这里用同样的环境变量启动，字节码写到同一个地方；放在收集用例之前，不占用例的限时。
    """
    # 只是准备工作：没起来或没按时退出都接着判题，问题由后面的用例说明
    with suppress(OSError, subprocess.TimeoutExpired):
        subprocess.run(
            [sys.executable, "-c", EMPTY_SERVER],
            env=get_default_environment(),
            # 标准输入是空的，服务读到结尾就退出
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=30,
            check=False,
        )
