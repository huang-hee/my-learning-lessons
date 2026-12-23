import { useEffect } from 'react';

/** 向外层上报有没有未保存的输入。表单卸载后不再算未保存。 */
export function useDirtyReport(dirty: boolean, onDirtyChange?: (dirty: boolean) => void) {
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);
}
