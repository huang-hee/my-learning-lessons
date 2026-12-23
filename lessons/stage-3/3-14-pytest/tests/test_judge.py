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
from dev.runner import AGAIN, ORDERS, REWRITTEN_CORRECT, Job, Judged, Run, order_label


@pytest.fixture(scope="module")
def judged() -> Judged:
    return Judged(target_dir())


def require_baseline(baseline: Run) -> None:
    if not baseline.passed:
        raise AssertionError(
            explain(
                "先修好在正确实现上失败的测试，再检查是否能发现错误实现",
                expected="正确实现上的每条测试都执行并通过",
                actual=baseline.describe(),
            )
        )


def keeps_result(judged: Judged, run: Run) -> bool:
    return run.passed and run.same_cases(judged.baseline)


def require_same_cases(judged: Judged, run: Run) -> None:
    """两次收集到的测试不同，就没法比较结果，先说清楚是这个原因。"""
    if changed := run.changed_cases(judged.baseline):
        raise AssertionError(
            explain(
                "同一份测试，这次收集到的和第一次不一样，没法比较结果。"
                "检查参数化的参数是不是收集时随机生成的，或者取自当前时间、集合的顺序",
                expected="每次收集到的测试和参数都相同；要用随机数据，放到测试函数里面生成",
                actual=f"和第一次相比，{changed}",
            )
        )


def detects(judged: Judged, *mutations: Mutation) -> None:
    require_baseline(judged.baseline)

    def found(run: Run) -> bool:
        return run.detects_error(judged.baseline)

    for mutation in mutations:
        result = judged.run(Job(mutation=mutation), found)
        if not found(result):
            require_same_cases(judged, result)
            raise AssertionError(
                explain(
                    f"换上「{mutation.label}」的实现后，检查 specs/ 里是否有对应场景和断言",
                    expected="至少一条原来通过的测试在测试函数执行时失败",
                    actual=result.describe(),
                )
            )

    # 正确的重写版都没通过时，它的错误版说明不了问题，由「换一种写法」那条要求报告
    rewritten = judged.run(REWRITTEN_CORRECT, lambda run: keeps_result(judged, run))
    if not keeps_result(judged, rewritten):
        return
    for mutation in mutations:
        result = judged.run(Job("rewritten", mutation), found)
        if not found(result):
            raise AssertionError(
                explain(
                    f"同样是「{mutation.label}」，换一种写法再犯一次，测试就发现不了。"
                    "检查是不是在比对源代码或内部数据，而不是调用后的结果",
                    expected="不管实现怎么写，只要行为错了，就有一条测试失败",
                    actual=result.describe(),
                )
            )


def test_correct_service(judged: Judged) -> None:
    """测试在正确的实现上全部通过"""
    require_baseline(judged.baseline)


def test_independent_runs(judged: Judged) -> None:
    """测试换顺序且连续运行仍然通过"""
    require_baseline(judged.baseline)
    for job in (AGAIN, *ORDERS):
        result = judged.run(job, lambda run: keeps_result(judged, run))
        if not keeps_result(judged, result):
            require_same_cases(judged, result)
            raise AssertionError(
                explain(
                    f"{order_label(job, result)}时测试结果变了，检查测试之间有没有共用"
                    "会话仓储、文件或替身，换掉的函数用完有没有还原",
                    expected="与正确实现的首次运行收集到相同的测试，且每条都通过",
                    actual=result.describe(),
                )
            )


def test_rewritten_service(judged: Judged) -> None:
    """实现换一种写法、行为不变时，测试仍然全部通过"""
    require_baseline(judged.baseline)
    result = judged.run(REWRITTEN_CORRECT, lambda run: keeps_result(judged, run))
    if not keeps_result(judged, result):
        require_same_cases(judged, result)
        raise AssertionError(
            explain(
                "会话服务换了一种写法：私有字段、内部函数和源代码都变了，"
                "公开的函数、类和接口行为不变，下面的测试却失败了。"
                "看它依赖了哪一样：读私有字段、调用或替换内部函数，还是比对源代码",
                expected="只通过公开的函数、方法和 HTTP 接口取结果，每条测试都通过",
                actual=result.describe(),
            )
        )


def test_detects_trim(judged: Judged) -> None:
    """能发现标题保留首尾空白"""
    detects(judged, TRIM)


def test_detects_invalid_lengths(judged: Judged) -> None:
    """能发现标题长度边界或错误字段有误"""
    detects(judged, EMPTY_TITLE, MAX_TITLE, REJECT_ONE_CHAR, REJECT_SIXTY_CHARS, WRONG_TITLE_FIELD)


def test_detects_list_leak(judged: Judged) -> None:
    """能发现列表混入其他用户的会话"""
    detects(judged, LIST_OWNER)


def test_detects_repeated_row(judged: Judged) -> None:
    """能发现翻页重复或末页仍返回游标"""
    detects(judged, LIST_CURSOR, LAST_PAGE_CURSOR)


def test_detects_missing_auth(judged: Judged) -> None:
    """能发现未带密钥也可以访问会话接口"""
    detects(judged, NO_KEY)


def test_detects_foreign_session(judged: Judged) -> None:
    """能发现可以读取其他用户的会话"""
    detects(judged, GET_OTHER)


def test_detects_private_field(judged: Judged) -> None:
    """能发现响应体公开了会话的归属字段"""
    detects(judged, EXPOSE_OWNER)
