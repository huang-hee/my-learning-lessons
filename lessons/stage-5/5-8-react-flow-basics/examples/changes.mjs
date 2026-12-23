import { NodeChangeset } from '@xyflow/react';

const nodes = ['a', 'b'].map((id) => ({ id, position: { x: 0, y: 0 }, data: { label: id } }));

// #region apply
function apply(name, change) {
  const next = new NodeChangeset([change]).applyTo(nodes);
  const a = next.find((node) => node.id === 'a');
  const b = next.find((node) => node.id === 'b');
  const kept = b === nodes[1] ? 'b 还是原来的对象' : 'b 也换了';
  console.log(`${name}：a 变成 ${a ? JSON.stringify(a) : '（没有了）'}，${kept}`);
}

apply('position', { type: 'position', id: 'a', position: { x: 8, y: 0 }, dragging: true });
apply('dimensions', { type: 'dimensions', id: 'a', dimensions: { width: 150, height: 39 } });
apply('select', { type: 'select', id: 'a', selected: true });
apply('data', { type: 'data', id: 'a', data: { label: '新标题' } });
apply('update', { type: 'update', id: 'a', item: { hidden: true } });
apply('remove', { type: 'remove', id: 'a' });
// #endregion apply
