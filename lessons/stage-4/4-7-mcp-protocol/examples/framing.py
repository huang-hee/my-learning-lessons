"""stdio 上一行就是一条消息：半行、两条一起写、通知、坏行，服务各怎么处理。"""

import json
import time

import use_solution  # noqa: F401
from probe import Probe, envelope


# region framing
def request(request_id: int) -> bytes:
    params = {"_meta": envelope()}
    message = {"jsonrpc": "2.0", "id": request_id, "method": "prompts/list", "params": params}
    return json.dumps(message).encode()


def got(probe: Probe, request_id: int) -> str:
    return f"收到 id={probe.receive(request_id)['id']} 的应答"


def main() -> None:
    with Probe(quiet=True) as probe:
        assert probe.process.stdin is not None
        line = request(1)
        probe.process.stdin.write(line[:40])
        probe.process.stdin.flush()
        time.sleep(0.3)
        print(f"只写了前 40 个字节：收到 {probe.lines.qsize()} 条应答")
        probe.send(line[40:])
        print(f"补上剩下的和换行：{got(probe, 1)}")

        probe.send(request(2) + b"\n" + request(3))
        print(f"一次写两行：{got(probe, 2)}，{got(probe, 3)}")

        probe.send(b'{"jsonrpc": "2.0", "method": "notifications/cancelled"}')
        probe.send("这一行不是 JSON".encode())
        probe.send(request(4))
        print(f"通知、坏行、请求各一行：只{got(probe, 4)}")


# endregion framing


if __name__ == "__main__":
    main()
