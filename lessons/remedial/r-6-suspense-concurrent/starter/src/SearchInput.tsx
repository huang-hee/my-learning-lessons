import { useLayoutEffect, useRef, type ReactElement } from 'react';
import { emitProbe } from './probe.ts';

export interface SearchInputProps {
  value: string;
  onChange: (value: string) => void;
}

/** 搜索框：受控输入框，每次提交新值时通知 probe。已经写好，不用改。 */
export function SearchInput({ value, onChange }: SearchInputProps): ReactElement {
  // 最近一次按键的时间，用来算「按键到输入框更新」等了多久
  const keyTimeRef = useRef<number | null>(null);

  useLayoutEffect(() => {
    emitProbe({ type: 'input', value, keyTime: keyTimeRef.current });
    keyTimeRef.current = null;
  }, [value]);

  return (
    <input
      className="search-input"
      type="search"
      aria-label="搜索关键词"
      placeholder="输入关键词，比如 react"
      autoComplete="off"
      value={value}
      onKeyDown={(event) => {
        // 浏览器给键盘事件的 timeStamp 是按键发生的时刻，主线程忙时事件要排队，这段等待也算进去
        keyTimeRef.current ??= event.timeStamp;
      }}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}
