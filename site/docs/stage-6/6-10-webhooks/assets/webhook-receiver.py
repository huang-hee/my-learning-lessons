"""生成 Webhook 接收时的校验顺序和处理结果。"""

import os
import sys
from pathlib import Path

if scripts := os.environ.get('DIAGRAM_KIT_SCRIPTS'):
    sys.path.insert(0, scripts)

from drawio_kit import TOKENS, Diagram  # noqa: E402

TOKENS.update(node_size=18, sub_size=15, edge_label_size=15)
base = Path(__file__).resolve().with_suffix('')
d = Diagram('Webhook 接收流程', '一条差旅制度发布事件，从原始字节到核对任务', scheme='macaron')

x, rx, w = 40, 389, 250
receive = d.box(x, 111, w, 66, '接收 POST /webhook', '保留原始字节，最多 16 KiB', role='peach')
auth = d.box(x, 220, w, 68, '验签和检查时间', '签名覆盖时间戳和原始字节', role='key')
parse = d.box(x, 331, w, 68, '解析并检查事件字段', '取签过名的事件 ID', role='lav')
apply = d.box(x, 442, w, 78, '按事件 ID 处理', '已成功就返回；进行中就等待', role='key')
ack = d.box(x, 568, w, 68, '200 确认收到', 'applied 或 duplicate', role='mint')

reject = d.box(rx, 220, w, 68, '401 拒收', '签名无效或超出 300 秒窗口', role='bad')
invalid = d.box(rx, 331, w, 68, '400 拒收', '已认证，事件内容无效', role='bad')
retry = d.box(rx, 442, w, 78, '503 可重试', '处理失败，释放进行中记录', role='apricot')

d.edge(receive, auth, src='B', dst='T')
d.edge(auth, parse, '通过', src='B', dst='T')
d.edge(parse, apply, '通过', src='B', dst='T')
d.edge(apply, ack, '成功', src='B', dst='T')
d.edge(auth, reject, src='R', dst='L')
d.edge(parse, invalid, src='R', dst='L')
d.edge(apply, retry, src='R', dst='L')

d.sticky(rx, 566, w, 72, '重试沿用事件 ID，每次投递可用新的签名时间戳。', role='note', size=15)
d.legend(40, 667, [('key', '验签或去重'), ('bad', '无效投递'), ('mint', '业务已确认')])
d.footer(40, 697, '读图：从上到下确认事件，向右是拒收或可重试的结果。', w=605)
d.save(str(base.with_suffix('.drawio')))
d.export(str(base.with_suffix('.drawio')), str(base.with_suffix('.png')), scale=d.scale_for(4000))
