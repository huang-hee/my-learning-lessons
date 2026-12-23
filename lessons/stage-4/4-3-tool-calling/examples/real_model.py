"""可选：让真实模型决定调用哪些工具，执行后把结果发回去。会产生费用，不影响判题。"""

import json
import os
import sys
from urllib.error import HTTPError

from chat_http import ask
from use_solution import round_tools

MAX_OUTPUT = 1000  # 控制费用；推理模型的思考也算在内，太小会被截断

QUESTIONS = (
    "上海是什么天气？单价 0.10 元，买 3 件多少钱？",
    "杭州今天热吗？",
    "写一句关于雨天的话。",
)

base_url = os.environ.get("LLM_BASE_URL", "")
model = os.environ.get("LLM_MODEL", "")
api_key = os.environ.get("LLM_API_KEY", "")
effort = os.environ.get("LLM_REASONING_EFFORT", "")
if not (base_url and model and api_key):
    sys.exit("先设置 LLM_BASE_URL、LLM_MODEL、LLM_API_KEY 三个环境变量，再运行。")

for question in QUESTIONS:
    print(question)
    messages = [{"role": "user", "content": question}]
    for _ in range(2):
        body = {
            "model": model,
            "messages": messages,
            "tools": round_tools.tool_definitions(),
            "max_completion_tokens": MAX_OUTPUT,
        }
        if effort:
            body["reasoning_effort"] = effort
        try:
            proxied = "://127.0.0.1" not in base_url
            choice = ask(base_url, body, api_key=api_key, use_proxy=proxied)
        except HTTPError as error:
            sys.exit(f"  服务返回 HTTP {error.code}：{error.read(500).decode('utf-8', 'replace')}")
        assistant = choice["message"]
        known = len(messages) + 1
        try:
            messages = round_tools.build_followup(messages, assistant, choice["finish_reason"])
        except round_tools.IncompleteReply as error:
            print(f"  停下：{error}")
            break
        for _, name, arguments in round_tools.read_tool_calls(assistant):
            print(f"  请求调用 {name} {arguments}")
        for message in messages[known:]:
            print(f"  工具结果 {json.loads(message['content'])}")
        if len(messages) == known:
            print(f"  回答：{assistant.get('content')}")
            break
