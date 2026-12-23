"""配图：一个请求从 Tomcat 线程到控制器，再到消息转换器的路径。

依赖 diagram-kit 的 drawio_kit 和 draw.io 桌面版命令行。运行前把环境变量 DIAGRAM_KIT_SCRIPTS
设为 drawio_kit.py 所在目录，运行后在本目录生成同名 .drawio 和 .png。
"""

import os
import sys

sys.path.insert(0, os.environ["DIAGRAM_KIT_SCRIPTS"])
from drawio_kit import TOKENS, Diagram  # noqa: E402

# 课文正文栏只有 680px 宽，画布收窄、字号放大，缩小显示后仍然看得清
TOKENS.update(node_size=16, sub_size=14, edge_label_size=14)

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = os.path.join(HERE, "request-path")

d = Diagram("一个请求经过哪些地方", "以 POST /api/chat 为例，左边一列都在同一个请求线程里", scheme="macaron")

d.group(40, 112, 470, 750, "请求线程（Tomcat 分配，每个请求一个）")
steps = [
    ("Tomcat", "读出请求行和请求头，不合法就不往下走", "ext"),
    ("过滤器链", "RequestIdFilter、字符编码……", "apricot"),
    ("DispatcherServlet", "按地址和方法找到要调用的控制器方法", "lav"),
    ("拦截器 preHandle", "这时已经知道是哪个方法", "apricot"),
    ("参数解析", "@RequestBody：JSON 转成 ChatRequest，@Valid 校验", "lav"),
    ("ChatController.chat", "你写的代码", "mint"),
    ("处理返回值", "普通对象、SseEmitter 走不同的处理", "lav"),
]
nodes = []
for i, (title, sub, role) in enumerate(steps):
    nodes.append(d.box(70, 152 + i * 100, 410, 66, title, sub, role=role))
for a, b in zip(nodes, nodes[1:]):
    d.edge(a, b, src="B", dst="T")

html = d.box(580, 145, 250, 80, "一段 HTML", "地址里有非法字符等，应用管不到", role="ext")
d.edge(nodes[0], html, src="R", dst="L", dashed=True)
back = d.box(580, 245, 250, 80, "FallbackErrorController", "过滤器抛出的异常，容器转发到 /error", role="peach")
d.edge(nodes[1], back, src="R", dst="L", dashed=True)
err = d.box(580, 502, 250, 116, "ApiExceptionHandler", "@RestControllerAdvice，Spring MVC 里的异常都到这里", role="peach")
d.edge(nodes[2], err, "405", src="R", dst=(0.5, 0), points=[(705, 385)])
d.edge(nodes[4], err, src="R", dst=(0, 0.42))
d.edge(nodes[5], err, src="R", dst=(0.5, 1), points=[(705, 685)])
conv = d.box(580, 732, 250, 80, "消息转换器", "Jackson 把对象写成 JSON", role="lav")
d.edge(nodes[6], conv, "普通对象", src="R", dst="L")
d.edge(err, conv, src="R", dst=(1, 0.35), points=[(856, 560), (856, 760)])
d.edge(back, conv, src="R", dst=(1, 0.65), points=[(882, 285), (882, 784)])
other = d.box(580, 870, 250, 80, "发送线程", "每次 send 写一条事件", role="mint")
d.edge(nodes[6], other, "SseEmitter：请求线程先还回去", src="B", dst="L", points=[(275, 910)])

d.legend(40, 980, [("lav", "Spring MVC 做的"), ("apricot", "可以插入自己的代码"), ("mint", "自己的业务代码"), ("peach", "统一处理异常"), ("ext", "容器做的")])
d.footer(40, 1012, "读图：过滤器抛出的异常 @RestControllerAdvice 接不到，要靠 /error。404 会先经过拦截器，再到 ApiExceptionHandler。", w=800)

d.save(NAME + ".drawio")
d.export(NAME + ".drawio", NAME + ".png", scale=d.scale_for(4000))
