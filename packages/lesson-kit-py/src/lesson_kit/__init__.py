"""Python 课程判题共用的工具。用法见 packages/lesson-kit-py/README.md。

判题插件（记录要求、把异常写成三段式说明、收尾）装了本包就自动加载，不用在 conftest 里写。
"""

from lesson_kit._assertions import (
    assert_equal,
    assert_no_raise,
    assert_raises,
    assert_raises_async,
    await_within,
    call_within,
    waiting_for,
)
from lesson_kit._errors import LessonKitError, ServiceUnavailableError, environment_problem, explain
from lesson_kit._target import import_target, lesson_dir, target_dir
from lesson_kit.mock_llm import MockLlm, start_mock_llm
from lesson_kit.process import PythonProcess, PythonResult, run_python, start_python
from lesson_kit.services import (
    SERVICE_STARTUP_TIMEOUT,
    Database,
    PostgresService,
    RedisService,
    start_postgres,
    start_redis,
)

__all__ = [
    "SERVICE_STARTUP_TIMEOUT",
    "Database",
    "LessonKitError",
    "MockLlm",
    "PostgresService",
    "PythonProcess",
    "PythonResult",
    "RedisService",
    "ServiceUnavailableError",
    "assert_equal",
    "assert_no_raise",
    "assert_raises",
    "assert_raises_async",
    "await_within",
    "call_within",
    "environment_problem",
    "explain",
    "import_target",
    "lesson_dir",
    "run_python",
    "start_mock_llm",
    "start_postgres",
    "start_python",
    "start_redis",
    "target_dir",
    "waiting_for",
]
