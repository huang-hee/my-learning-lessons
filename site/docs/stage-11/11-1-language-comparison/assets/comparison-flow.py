#!/usr/bin/env python3
import os
import sys
sys.path.insert(0, '/Users/huanghe/.agents/skills/diagram-kit/scripts')
from drawio_kit import Diagram
HERE = os.path.dirname(os.path.abspath(__file__))
MIN_SIDE = int(os.environ.get('DIAGRAM_MIN_SIDE', 4000))
d = Diagram('四门语言的可比采样流程', '先固定规格和工作负载，再记录数字与限制')
spec = d.box(120, 120, 250, 70, '固定请求规格', '256 字节 JSON · 不访问外网', role='peach')
workload = d.box(120, 250, 250, 70, '固定工作负载', '请求数 · 载荷大小 · 重复次数', role='apricot')
node = d.box(480, 150, 180, 70, 'Node.js', '同一输入', role='lav')
python = d.box(480, 260, 180, 70, 'Python', '同一输入', role='lav')
rust = d.box(480, 370, 180, 70, 'Rust', '同一输入', role='lav')
go = d.box(480, 480, 180, 70, 'Go', '同一输入', role='lav')
report = d.box(820, 270, 260, 90, '比较报告', '延迟 · 吞吐 · 内存 · 开发体验', role='mint')
d.panel(820, 410, 260, '限制', ['合成样本不能推出语言排名', '真实测量要固定机器和参数'], kind='soft')
d.edge(spec, workload, src='B', dst='T', key=True)
for target in (node, python, rust, go): d.edge(workload, target, src='R', dst='L')
for source in (node, python, rust, go): d.edge(source, report, src='R', dst='L')
d.legend(120, 620, [('peach', '规格'), ('apricot', '工作负载'), ('lav', '语言采样'), ('mint', '报告')])
d.footer(120, 680, '读图：四门语言共享同一输入和工作负载，报告同时记录数字、体验与限制。')
name = os.path.join(HERE, 'comparison-flow')
d.save(name + '.drawio')
d.export(name + '.drawio', name + '.png', scale=d.scale_for(MIN_SIDE))
