"""三种没有类型信息的导入，只给 mypy 看，不运行。"""
# ruff: noqa: F401

# region source
import no_such_lib
import pytest_timeout
import yaml

# endregion source
