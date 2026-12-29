"""启动带令牌校验的 HTTP 服务，再运行后面给出的命令。

命令从环境变量 MCP_URL、MCP_TOKEN 读到地址和令牌，跑完后服务自动停止。
"""

import asyncio
import os
import sys
from importlib import import_module
from pathlib import Path
from tempfile import TemporaryDirectory

from starlette.applications import Starlette

from examples.issuer import ISSUER, Issuer
from examples.local_http import serve
from examples.sample_data import seed_reports


async def main(command: list[str]) -> int:
    sys.path.insert(0, str(Path(__file__).parents[1] / "solution"))
    module = import_module("reports_server")
    issuer = Issuer()
    with TemporaryDirectory(prefix="mll-reports-") as scratch:
        db_path = Path(scratch) / "reports.sqlite"
        seed_reports(db_path)

        def build(url: str) -> Starlette:
            rules = module.TokenRules(issuer=ISSUER, resource=url, public_key=issuer.public_key)
            app = module.create_http_app(db_path, rules)
            assert isinstance(app, Starlette)
            return app

        async with serve(build) as url:
            env = {**os.environ, "MCP_URL": url, "MCP_TOKEN": issuer.issue("xiaolin", url)}
            process = await asyncio.create_subprocess_exec(*command, env=env)
            return await process.wait()


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit("用法：python -m examples.run_with_http 命令 参数…")
    raise SystemExit(asyncio.run(main(sys.argv[1:])))
