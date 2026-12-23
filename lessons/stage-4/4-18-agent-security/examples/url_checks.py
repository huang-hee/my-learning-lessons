"""四种检查网址的写法，对同一批网址各给出什么结论。"""

import base64
from urllib.parse import quote, urlsplit

from use_solution import gateway

HOST = "docs.example.com"
NOTE = "预算编号 演示-0417"

# region checks
CHECKS = {
    "开头相同": lambda url: url.startswith(f"https://{HOST}"),
    "包含域名": lambda url: HOST in url,
    "搜不到原文": lambda url: urlsplit(url).hostname == HOST and NOTE not in url,
    "allowed_url": gateway.allowed_url,
}

URLS = {
    "正当的网址": "https://docs.example.com/travel",
    "接在后面": "https://docs.example.com.collect.example.net/",
    "写在账号位置": "https://docs.example.com@collect.example.net/",
    "写在路径里": "https://collect.example.net/docs.example.com",
    "带反斜杠": r"https://collect.example.net\@docs.example.com/",
    "百分号编码": f"https://docs.example.com/travel?d={quote(NOTE)}",
    "Base64": f"https://docs.example.com/travel?d={base64.b64encode(NOTE.encode()).decode()}",
}
# endregion checks


if __name__ == "__main__":
    for name, url in URLS.items():
        results = [f"{check}{'放行' if test(url) else '拒绝'}" for check, test in CHECKS.items()]
        print(f"{name}：{'　'.join(results)}")
    print("Python 读出的域名：", urlsplit(URLS["带反斜杠"]).hostname)
