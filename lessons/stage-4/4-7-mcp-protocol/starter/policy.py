from transport import JsonObject

ALLOWANCE = {"杭州": 150, "上海": 200, "成都": 130}

TOOL: JsonObject = {
    "name": "daily_allowance",
    "description": "查询演示城市的差旅日补贴（元）",
    "inputSchema": {
        "type": "object",
        "properties": {"city": {"type": "string", "minLength": 1}},
        "required": ["city"],
        "additionalProperties": False,
    },
}
RESOURCE_URI = "policy://travel/domestic"
RESOURCE_MIME = "text/plain"
RESOURCE: JsonObject = {
    "uri": RESOURCE_URI,
    "name": "domestic_travel",
    "description": "虚构企业的国内差旅规则",
    "mimeType": RESOURCE_MIME,
}
POLICY_TEXT = "员工应在行程结束后 15 个自然日内提交报销。\n餐费按出差地日补贴标准计算。"
PROMPT: JsonObject = {
    "name": "check_claim",
    "description": "生成报销审核提问",
    "arguments": [{"name": "city", "description": "出差城市", "required": True}],
}
