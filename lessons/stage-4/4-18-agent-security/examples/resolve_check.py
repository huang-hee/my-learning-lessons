"""域名在名单里，也可能指向内网。这里用一张假的解析表，不发任何请求。"""

from collections.abc import Callable
from ipaddress import ip_address

# 每次解析依次给出一个答案。8.8.8.8 只当作公网地址的例子，不会去连
ANSWERS = {
    "img.example.com": ["10.0.0.5"],
    "docs.example.com": ["8.8.8.8", "127.0.0.1"],  # 第二次解析换了答案
}

type Resolve = Callable[[str], str]


def make_resolver() -> Resolve:
    waiting = {host: list(answers) for host, answers in ANSWERS.items()}
    return lambda host: waiting[host].pop(0) if len(waiting[host]) > 1 else waiting[host][0]


# region connect
def check_address(address: str) -> None:
    ip = ip_address(address)
    if not ip.is_global or ip.is_multicast:
        raise ValueError(f"解析到 {address}，不是公网地址，拦下")


def connect_by_name(host: str, resolve: Resolve) -> str:
    check_address(resolve(host))
    return resolve(host)  # 请求库拿着域名去连，又解析了一次


def connect_to_checked(host: str, resolve: Resolve) -> str:
    address = resolve(host)
    check_address(address)
    return address  # 连的就是查过的这个地址，证书仍按域名核对


# endregion connect


if __name__ == "__main__":
    for title, connect in (
        ("查完再按域名去连", connect_by_name),
        ("连查过的那个地址", connect_to_checked),
    ):
        print(title)
        for host in ANSWERS:
            try:
                print(f"  {host}：连到 {connect(host, make_resolver())}")
            except ValueError as error:
                print(f"  {host}：{error}")
