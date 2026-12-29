"""调用嵌入接口：分批、按 index 对回原位、遇到 429 等一会儿重试、核对维度。

脚本自己在 127.0.0.1 起一个假服务，请求和响应的格式与 OpenAI 的 /v1/embeddings 相同，
向量用 hash_embedding.py 的散列算出来。
"""

import json
import threading
import time
from collections.abc import Sequence
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.error import HTTPError
from urllib.request import ProxyHandler, Request, build_opener

from hash_embedding import DIMENSIONS, hash_embed, pieces

from kb import load_chunks

MAX_BATCH = 16  # 假服务一次最多收这么多条


class FakeEmbeddings(BaseHTTPRequestHandler):
    calls = 0

    def do_POST(self) -> None:
        FakeEmbeddings.calls += 1
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        texts = body["input"]
        if len(texts) > MAX_BATCH:
            self.reply(400, {"error": {"message": f"一次最多 {MAX_BATCH} 条"}})
        elif FakeEmbeddings.calls == 2:
            self.reply(429, {"error": {"message": "请求太多"}}, retry_after="0.2")
        else:
            data = [
                {"object": "embedding", "index": index, "embedding": hash_embed(text)}
                for index, text in enumerate(texts)
            ]
            tokens = sum(len(pieces(text)) for text in texts)
            usage = {"prompt_tokens": tokens, "total_tokens": tokens}
            # 协议只承诺每一项带 index，没有承诺顺序。这里故意倒着返回
            answer = {"object": "list", "data": data[::-1], "model": body["model"], "usage": usage}
            self.reply(200, answer)

    def reply(self, status: int, body: object, retry_after: str | None = None) -> None:
        content = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(content)))
        if retry_after:
            self.send_header("Retry-After", retry_after)
        self.end_headers()
        self.wfile.write(content)

    def log_message(self, format: str, *args: object) -> None:
        pass


# region request
def post(base_url: str, texts: Sequence[str]) -> dict:
    body = {"model": "demo-embedding", "input": list(texts), "encoding_format": "float"}
    request = Request(
        f"{base_url}/embeddings",
        data=json.dumps(body).encode(),
        headers={"Content-Type": "application/json"},
    )
    # 假服务在本机，不走系统代理
    with build_opener(ProxyHandler({})).open(request, timeout=30) as response:
        return json.load(response)


# endregion request


# region batch
def embed_batch(base_url: str, texts: Sequence[str], attempts: int = 3) -> list[list[float]]:
    for attempt in range(1, attempts + 1):
        try:
            answer = post(base_url, texts)
            break
        except HTTPError as error:
            if attempt == attempts or (error.code != 429 and error.code < 500):
                raise
            try:
                wait = float(error.headers.get("Retry-After", ""))
            except ValueError:  # 没有给，或者给的是一个日期
                wait = 2.0**attempt
            print(f"  第 {attempt} 次得到 {error.code}，等 {wait} 秒再试")
            time.sleep(wait)
    vectors: list[list[float] | None] = [None] * len(texts)
    for item in answer["data"]:
        vectors[item["index"]] = item["embedding"]
    wrong = [index for index, vector in enumerate(vectors) if len(vector or []) != DIMENSIONS]
    if wrong:
        raise ValueError(f"第 {wrong} 条没有得到 {DIMENSIONS} 维的向量")
    print(f"  {len(texts)} 条，{answer['usage']['prompt_tokens']} 个 token")
    return [vector for vector in vectors if vector is not None]


def embed_all(base_url: str, texts: Sequence[str]) -> list[list[float]]:
    vectors: list[list[float]] = []
    for start in range(0, len(texts), MAX_BATCH):
        vectors += embed_batch(base_url, texts[start : start + MAX_BATCH])
    return vectors


# endregion batch


def main() -> None:
    server = ThreadingHTTPServer(("127.0.0.1", 0), FakeEmbeddings)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    base_url = f"http://127.0.0.1:{server.server_port}/v1"
    try:
        texts = [chunk.search_text for chunk in load_chunks()]
        print(f"{len(texts)} 个片段，每批 {MAX_BATCH} 条")
        vectors = embed_all(base_url, texts)
        print(f"得到 {len(vectors)} 条向量，每条 {len(vectors[0])} 维")
        print(f"第一条对得上第一个片段：{vectors[0] == hash_embed(texts[0])}")
    finally:
        server.shutdown()


if __name__ == "__main__":
    main()
