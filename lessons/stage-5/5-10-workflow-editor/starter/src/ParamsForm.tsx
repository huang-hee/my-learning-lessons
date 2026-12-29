import { useState } from 'react';
import { flowStore } from './flowStore.ts';
import { casesOf, definitionOf, type BranchCase, type Params, type StepKind } from './workflow.ts';

const { setParams } = flowStore.getState();

type FormProps = { id: string; kind: StepKind; params: Params };

/** 节点里的参数表单。输入的内容存进节点的 params，不放在组件自己的 state 里 */
export function ParamsForm({ id, kind, params }: FormProps) {
  const fields = definitionOf(kind).fields.map(({ name, label, type }) => (
    <label key={name} className="card-field">
      {label}
      {type === 'number' ? (
        <NumberInput
          value={Number(params[name])}
          onChange={(value) => setParams(id, { ...params, [name]: value }, name)}
        />
      ) : (
        <input
          value={typeof params[name] === 'string' ? params[name] : ''}
          onChange={(event) => setParams(id, { ...params, [name]: event.target.value }, name)}
        />
      )}
    </label>
  ));
  return (
    <>
      {fields}
      {kind === 'branch' && <BranchCases id={id} params={params} />}
    </>
  );
}

/** 清空、只打了负号这些还不是数字的内容先留在输入框里，是合格的数字才存进 params */
function NumberInput({ value, onChange }: { value: number; onChange: (value: number) => void }) {
  const [typing, setTyping] = useState<string>();
  return (
    <input
      type="number"
      min={0}
      value={typing ?? value}
      onChange={(event) => {
        setTyping(event.target.value);
        const number = event.target.valueAsNumber;
        if (number >= 0) onChange(number);
      }}
      onBlur={() => setTyping(undefined)}
    />
  );
}

function BranchCases({ id, params }: Pick<FormProps, 'id' | 'params'>) {
  const cases = casesOf(params);
  const save = (next: readonly BranchCase[], typing?: string) =>
    setParams(id, { ...params, cases: next }, typing);

  function add() {
    let number = cases.length + 1;
    while (cases.some((item) => item.id === `c${number}`)) number++;
    save([...cases, { id: `c${number}`, label: `分支 ${number}` }]);
  }

  function moveUp(index: number) {
    const next = [...cases];
    [next[index - 1], next[index]] = [next[index]!, next[index - 1]!];
    save(next);
  }

  return (
    <div className="card-cases">
      {cases.map((item, index) => (
        <div key={item.id}>
          <input
            aria-label={`分支 ${index + 1} 的名称`}
            value={item.label}
            onChange={(event) =>
              save(
                cases.map((other) =>
                  other === item ? { ...other, label: event.target.value } : other,
                ),
                item.id,
              )
            }
          />
          <button
            type="button"
            aria-label={`上移「${item.label}」`}
            disabled={index === 0}
            onClick={() => moveUp(index)}
          >
            ↑
          </button>
          <button
            type="button"
            aria-label={`去掉「${item.label}」`}
            onClick={() => save(cases.filter((other) => other !== item))}
          >
            ×
          </button>
          <small>值是 {item.id} 时走这里</small>
        </div>
      ))}
      <button type="button" onClick={add}>
        添加分支
      </button>
    </div>
  );
}
