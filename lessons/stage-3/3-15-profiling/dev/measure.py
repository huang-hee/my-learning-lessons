"""用起始代码剖析一份样本，打印各函数实际被调用的次数。判题在起始代码目录里运行它。"""

import asyncio
import cProfile
import json
import sys
from contextlib import redirect_stdout
from io import StringIO

sys.path.insert(0, ".")

from profile_request import run  # noqa: E402
from stats_source import make_sample  # noqa: E402

sample = make_sample(int(sys.argv[1]))
with redirect_stdout(StringIO()), cProfile.Profile() as profile:
    asyncio.run(run(sample))
compared = sum(
    entry.callcount
    for entry in profile.getstats()
    if not isinstance(entry.code, str) and entry.code.co_name == "same_session"
)
calls = sample.source.calls
print(
    json.dumps(
        {
            "same_session": compared,
            "list_messages": calls["message_queries"],
            "load_policy": calls["load_policy"],
            "load_policy_rows": 2 * calls["load_policy"],
        }
    )
)
