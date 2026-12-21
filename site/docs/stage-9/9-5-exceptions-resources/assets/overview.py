from pathlib import Path
from xml.etree.ElementTree import Element, SubElement, ElementTree

specs = {
'9-5-exceptions-resources': ('异常与资源', ['Reader', 'try-with-resources', 'TaskException(cause)'], ['Reader', '自动 close', '包装 IOException']),
'9-6-maven': ('Maven 多模块', ['根 POM', 'core', 'app'], ['modules', 'reactor 先构建', 'Formatter']),
'9-7-jvm-memory-classloading': ('JVM 内存与加载', ['Java 进程', '堆 / 栈 / 元空间', 'MemoryMXBean + ClassLoader'], ['观察', '分配边界', '类加载上下文']),
'9-8-gc-tuning': ('GC 观察链路', ['对象分配', 'System.gc 请求', '-Xlog:gc 文件'], ['释放引用', '请求', '核对日志']),
}
for slug, (title, nodes, labels) in specs.items():
    asset_dir = Path(__file__).parent
    png = asset_dir / 'overview.png'
    if not png.is_file():
        raise FileNotFoundError(png)
    out = asset_dir / 'overview.drawio'
    root = Element('mxfile', {'host':'app.diagrams.net', 'modified':'2026-12-18T00:00:00.000Z', 'agent':'mll-diagram-script'})
    diagram = SubElement(root, 'diagram', {'id':slug, 'name':title})
    model = SubElement(diagram, 'mxGraphModel', {'dx':'1200','dy':'800','grid':'1','gridSize':'10','guides':'1','tooltips':'1','connect':'1','arrows':'1','fold':'1','page':'1','pageScale':'1','pageWidth':'1600','pageHeight':'900','math':'0','shadow':'0'})
    graph = SubElement(model, 'root')
    SubElement(graph, 'mxCell', {'id':'0'}); SubElement(graph, 'mxCell', {'id':'1','parent':'0'})
    for i, node in enumerate(nodes, 2):
        cell = SubElement(graph, 'mxCell', {'id':str(i), 'value':node, 'style':'rounded=1;whiteSpace=wrap;html=1;fillColor=#dae8fc;strokeColor=#6c8ebf;fontSize=20;', 'vertex':'1','parent':'1'})
        SubElement(cell, 'mxGeometry', {'x':str(80+(i-2)*360), 'y':'180','width':'260','height':'90','as':'geometry'})
    for i, label in enumerate(labels):
        edge = SubElement(graph, 'mxCell', {'id':f'e{i}', 'value':label, 'style':'edgeStyle=orthogonalEdgeStyle;rounded=0;orthogonalLoop=1;jettySize=auto;html=1;endArrow=block;endFill=1;fontSize=16;', 'edge':'1','parent':'1','source':str(i+2), 'target':str(i+3) if i < len(labels)-1 else str(i+4)})
        SubElement(edge, 'mxGeometry', {'relative':'1','as':'geometry'})
    out.parent.mkdir(parents=True, exist_ok=True)
    ElementTree(root).write(out, encoding='utf-8', xml_declaration=True)
