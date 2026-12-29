from dataclasses import dataclass

from policy import ALLOWANCE, POLICY_TEXT, PROMPT, RESOURCE, RESOURCE_MIME, RESOURCE_URI, TOOL
from transport import JsonObject, ProtocolError, object_params, run

VERSION = "2026-07-28"
META_NAME = "io.modelcontextprotocol/{}".format


@dataclass(frozen=True)
class Request:
    """一条请求。用完就丢，什么都不留给下一条。"""

    method: str
    params: JsonObject

    def check(self) -> None:
        meta = self.params.get("_meta")
        needed = {META_NAME("protocolVersion"), META_NAME("clientCapabilities")}
        if not isinstance(meta, dict) or not needed <= meta.keys():
            raise ProtocolError(-32602, "缺少每条请求都要带的 _meta 字段")
        version = meta[META_NAME("protocolVersion")]
        if not isinstance(version, str):
            raise ProtocolError(-32602, "protocolVersion 应当是字符串")
        if version != VERSION:
            detail = {"requested": version, "supported": [VERSION]}
            raise ProtocolError(-32022, f"只支持 {VERSION}", detail)

    def city(self) -> object:
        return object_params(self.params.get("arguments", {})).get("city")

    def body(self) -> JsonObject:
        match self.method:
            case "server/discover":
                capabilities: JsonObject = {"prompts": {}, "resources": {}, "tools": {}}
                return {"capabilities": capabilities, "supportedVersions": [VERSION]}
            case "tools/list":
                return {"tools": [TOOL]}
            case "resources/list":
                return {"resources": [RESOURCE]}
            case "prompts/list":
                return {"prompts": [PROMPT]}
            case "tools/call" if self.params.get("name") == TOOL["name"]:
                return self.allowance()
            case "resources/read" if self.params.get("uri") == RESOURCE_URI:
                item = {"uri": RESOURCE_URI, "text": POLICY_TEXT, "mimeType": RESOURCE_MIME}
                return {"contents": [item]}
            case "prompts/get" if self.params.get("name") == PROMPT["name"] and self.city():
                content = {"type": "text", "text": f"{self.city()}的报销材料合规吗？"}
                return {"messages": [{"role": "user", "content": content}]}
            case "tools/call" | "resources/read" | "prompts/get":
                raise ProtocolError(-32602, "找不到要的东西，或者参数不对")
            case _:
                raise ProtocolError(-32601, "不认识的方法")

    def allowance(self) -> JsonObject:
        extra = object_params(self.params.get("arguments", {})).keys() - {"city"}
        city = self.city()
        found = not extra and isinstance(city, str) and city in ALLOWANCE
        text = f"{city} {ALLOWANCE[str(city)]} 元" if found else f"{city} 没有补贴标准或参数不对"
        return {"isError": not found, "content": [{"type": "text", "text": text}]}

    def answer(self) -> JsonObject:
        self.check()
        result = self.body() | {"resultType": "complete"}
        if self.method not in ("tools/call", "prompts/get"):
            result |= {"ttlMs": 0, "cacheScope": "private"}
        return result | {"_meta": {META_NAME("serverInfo"): {"name": "travel", "version": "3.1"}}}


if __name__ == "__main__":
    run(lambda method, params: Request(method, params).answer())
