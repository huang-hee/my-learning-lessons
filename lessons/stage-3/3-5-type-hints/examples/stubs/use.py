"""同样的函数，一个没有类型，一个配了 .pyi 存根。"""

# region source
from typing import reveal_type

import billing
import pricing

reveal_type(pricing.price(2000))
reveal_type(billing.price(2000))
billing.price("2000")
# endregion source
