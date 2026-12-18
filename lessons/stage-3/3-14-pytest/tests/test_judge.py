from pathlib import Path
from tempfile import TemporaryDirectory

import pytest
from lesson_kit import explain, target_dir

from dev.mutants import (
    EMPTY_TITLE,
    EXPOSE_OWNER,
    GET_OTHER,
    LAST_PAGE_CURSOR,
    LIST_CURSOR,
    LIST_OWNER,
    MAX_TITLE,
    NO_KEY,
    REJECT_ONE_CHAR,
    REJECT_SIXTY_CHARS,
    TRIM,
    WRONG_TITLE_FIELD,
    Mutation,
)
from dev.runner import Run, prepare, run, run_variant


@pytest.fixture(scope="module")
def baseline() -> Run:
    return run_variant(target_dir())


def require_baseline(baseline: Run) -> None:
    if not baseline.passed:
        raise AssertionError(
            explain(
                "先修好在正确实现上失败的测试，再检查是否能发现错误实现",
                expected="正确实现上的每条测试都执行并通过",
                actual=baseline.describe(),
            )
        )


def detects(baseline: Run, *mutations: Mutation) -> None:
    require_baseline(baseline)
    for mutation in mutations:
        result = run_variant(target_dir(), mutation)
        if not result.detects_error(baseline):
            raise AssertionError(
                explain(
                    f"换上「{mutation.label}」的实现后，检查 specs/ 里是否有对应场景和断言",
                    expected="至少一条原来通过的测试在测试函数执行时失败",
                    actual=result.describe(),
                )
            )


def test_correct_service(baseline: Run) -> None:
    """测试在正确的实现上全部通过"""
    require_baseline(baseline)


def test_independent_runs(baseline: Run) -> None:
    """测试换顺序且连续运行仍然通过"""
    require_baseline(baseline)

    def check_order(result: Run, label: str) -> None:
        if not result.passed or not result.same_cases(baseline):
            raise AssertionError(
                explain(
                    f"{label}时测试结果变了，检查是否共用会话仓储、文件或替身",
                    expected="与正确实现的首次运行收集到相同的测试，且每条都通过",
                    actual=result.describe(),
                )
            )

    target = target_dir()
    with TemporaryDirectory(prefix="mll-pytest-") as folder:
        root = Path(folder)
        prepare(root, target)
        check_order(run(root), "第一次正序")
        check_order(run(root), "同目录第二次正序")

    check_order(run_variant(target, order="reverse"), "倒序")
    check_order(run_variant(target, order="shuffle"), "打乱顺序")
    # 正序和倒序让首尾两条先跑，再从中间抽三个起点。
    # 每次保留完整测试集，让 pytest 继续管理夹具和收尾。
    last = len(baseline.cases) - 1
    starts = {last * part // 4 for part in (1, 2, 3)} - {0, last}
    for first in sorted(starts):
        check_order(run_variant(target, order=first), f"第 {first + 1} 条测试先运行")


def test_detects_trim(baseline: Run) -> None:
    """能发现标题保留首尾空白"""
    detects(baseline, TRIM)


def test_detects_invalid_lengths(baseline: Run) -> None:
    """能发现标题长度边界或错误字段有误"""
    detects(
        baseline, EMPTY_TITLE, MAX_TITLE, REJECT_ONE_CHAR, REJECT_SIXTY_CHARS, WRONG_TITLE_FIELD
    )


def test_detects_list_leak(baseline: Run) -> None:
    """能发现列表混入其他用户的会话"""
    detects(baseline, LIST_OWNER)


def test_detects_repeated_row(baseline: Run) -> None:
    """能发现翻页重复或末页仍返回游标"""
    detects(baseline, LIST_CURSOR, LAST_PAGE_CURSOR)


def test_detects_missing_auth(baseline: Run) -> None:
    """能发现未带密钥也可以访问会话接口"""
    detects(baseline, NO_KEY)


def test_detects_foreign_session(baseline: Run) -> None:
    """能发现可以读取其他用户的会话"""
    detects(baseline, GET_OTHER)


def test_detects_private_field(baseline: Run) -> None:
    """能发现响应体公开了会话的归属字段"""
    detects(baseline, EXPOSE_OWNER)
