from pathlib import Path
from tempfile import TemporaryDirectory

from documents import Chunk
from knowledge_store import IndexBuildError, Store

SOURCE_ID = "travel-policy"
TITLE = "差旅管理办法"


def policy(limit: int) -> bytes:
    text = f"🧳 差旅管理办法\r\n\r\n第 4.2 条 上海住宿每晚上限 {limit} 元。超出部分须补充说明。"
    return text.encode("utf-8")


def fail_once(_chunks: list[Chunk]) -> dict[str, list[str]]:
    raise IndexBuildError("索引构建失败")


def show_hit(store: Store) -> None:
    hits = store.lookup(SOURCE_ID, "住宿")
    if hits:
        hit = hits[0]
        print(f"活动版本 v{hit['version']} [{hit['start']}, {hit['end']}) {hit['quote']}")
    else:
        print("暂无可查活动版本")


def main() -> None:
    with TemporaryDirectory() as directory:
        store = Store(Path(directory) / "knowledge.sqlite3")
        print("第 1 幕　上传并发布首版")
        first = store.upload(SOURCE_ID, TITLE, policy(650))
        if first <= 0:
            print("上传功能待完成")
            return
        store.publish(SOURCE_ID, first)
        show_hit(store)

        print("第 2 幕　新草稿未发布，索引失败后仍读首版")
        second = store.upload(SOURCE_ID, TITLE, policy(700))
        show_hit(store)
        try:
            if not store.publish(SOURCE_ID, second, fail_once):
                print(f"v{second} 索引未发布")
        except IndexBuildError:
            print("索引异常还没转换为失败结果")
        show_hit(store)

        print("第 3 幕　重试同一草稿，发布后回滚")
        store.publish(SOURCE_ID, second)
        show_hit(store)
        store.rollback(SOURCE_ID, first)
        show_hit(store)


if __name__ == "__main__":
    main()
