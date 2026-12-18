"""lru_cache 用在方法上：self 成了缓存的键，实例一直被缓存引用着，释放不掉。

运行：uv run python -m examples.lru_method
"""

import functools
import gc
import weakref


# region leak
class Tokenizer:
    def __init__(self, model):
        self.model = model

    @functools.lru_cache(maxsize=1024)  # noqa: B019  故意演示：ruff 会报这一行
    def count(self, text):
        return len(text.split())


tokenizer = Tokenizer("model-a")
tokenizer.count("你好 世界")
alive = weakref.ref(tokenizer)  # 弱引用：不阻止回收，只用来看对象还在不在
del tokenizer
gc.collect()
print(f"方法上的 lru_cache：删掉实例后它还在吗？{alive() is not None}")
print(f"  缓存里的键数：{Tokenizer.count.cache_info().currsize}")
# endregion leak


# region fix
@functools.lru_cache(maxsize=1024)
def count_words(text):
    return len(text.split())


class SafeTokenizer:
    def __init__(self, model):
        self.model = model

    def count(self, text):
        return count_words(text)  # 缓存只用 text 做键，不牵扯实例


safe = SafeTokenizer("model-a")
safe.count("你好 世界")
alive = weakref.ref(safe)
del safe
gc.collect()
print(f"缓存放在模块级函数上：删掉实例后它还在吗？{alive() is not None}")
# endregion fix
