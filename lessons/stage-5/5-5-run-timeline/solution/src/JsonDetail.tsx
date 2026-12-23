// 工具参数和结果里的 JSON。这个文件是现成的，练习里不用改。
import { useMemo, useState, type ReactElement } from 'react';

const PREVIEW = 400;

/** 短的写成一行，长的才缩进 */
function format(value: unknown): string {
  const line = JSON.stringify(value) ?? '';
  return line.length <= 80 ? line : JSON.stringify(value, null, 2);
}

// region json-detail
/** 展开之后才转成文字；太长时先给开头一段，点按钮再放出全文 */
export function JsonDetail({ label, value }: { label: string; value: unknown }): ReactElement {
  const [full, setFull] = useState(false);
  const text = useMemo(() => format(value), [value]);
  const long = text.length > PREVIEW;
  return (
    <div className="detail">
      <pre aria-label={label}>{full || !long ? text : `${text.slice(0, PREVIEW)}…`}</pre>
      {long && (
        <button type="button" aria-expanded={full} onClick={() => setFull((value) => !value)}>
          {full ? '收起' : `显示全部 ${text.length} 个字符`}
        </button>
      )}
    </div>
  );
}
// endregion json-detail
