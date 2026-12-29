"""用不同的令牌访问 HTTP 版服务，看状态码和登录提示。"""

import asyncio
import json
from pathlib import Path
from tempfile import TemporaryDirectory

import httpx2
import use_solution  # noqa: F401
from reports_server import TokenRules, create_http_app
from starlette.applications import Starlette

from examples.issuer import ISSUER, Issuer
from examples.local_http import serve
from examples.sample_data import seed_reports

META = {
    "io.modelcontextprotocol/protocolVersion": "2026-07-28",
    "io.modelcontextprotocol/clientCapabilities": {},
}
BODY = {"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {"_meta": META}}
HEADERS = {
    "Accept": "application/json, text/event-stream",
    "MCP-Protocol-Version": "2026-07-28",
    "Mcp-Method": "tools/list",
}


# region codes
async def show(http: httpx2.AsyncClient, url: str, title: str, token: str | None) -> None:
    headers = HEADERS | ({"Authorization": f"Bearer {token}"} if token else {})
    response = await http.post(url, headers=headers, json=BODY)
    print(f"{title}：{response.status_code}")
    if challenge := response.headers.get("www-authenticate"):
        shown = challenge.replace(url.removesuffix("/mcp"), "http://127.0.0.1:端口")
        scheme, _, details = shown.partition(" ")
        print(f"  WWW-Authenticate: {scheme}")
        for detail in details.split(", "):
            print(f"    {detail}")


async def main() -> None:
    issuer = Issuer()
    with TemporaryDirectory() as scratch:
        db_path = Path(scratch) / "demo.sqlite"
        seed_reports(db_path)

        def build(url: str) -> Starlette:
            return create_http_app(db_path, TokenRules(ISSUER, url, issuer.public_key))

        async with serve(build) as url, httpx2.AsyncClient(trust_env=False) as http:
            other = "https://mail.example.com/mcp"
            await show(http, url, "没带令牌", None)
            await show(http, url, "签发给邮件服务的令牌", issuer.issue("xiaolin", other))
            await show(http, url, "没有查询权限", issuer.issue("xiaolin", url, scope="profile"))
            await show(http, url, "合格的令牌", issuer.issue("xiaolin", url))
            base = url.removesuffix("/mcp")
            found = await http.get(f"{base}/.well-known/oauth-protected-resource/mcp")
            servers = json.dumps(found.json()["authorization_servers"])
            print(f"去哪里登录：{servers}")


# endregion codes


if __name__ == "__main__":
    asyncio.run(main())
