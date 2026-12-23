from typing import Any


class ModelClient:
    async def complete(self, prompt: str, *, max_tokens: int) -> str:
        raise NotImplementedError("真实的客户端会发 HTTP 请求")


async def suggest_title(client: ModelClient, text: str) -> str:
    reply = await client.complete(f"给这段对话起标题：{text}", max_tokens=20)
    return reply.strip()


# client 没写具体类型，参数名又写错了：complete 收的是 max_tokens
async def suggest_title_typo(client: Any, text: str) -> str:
    reply = await client.complete(f"给这段对话起标题：{text}", limit=20)
    return str(reply).strip()
