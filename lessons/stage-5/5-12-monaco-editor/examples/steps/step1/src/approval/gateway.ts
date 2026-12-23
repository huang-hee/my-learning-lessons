import type { Problem } from '../ui/editor-types.ts';

/** 保存一个文件。服务端不接受时返回带字段路径的问题 */
export async function saveFile(name: string, text: string): Promise<Problem[]> {
  const response = await fetch(`/api/notice-files/${name}`, { method: 'PUT', body: text });
  if (response.status === 422) return ((await response.json()) as { errors: Problem[] }).errors;
  if (!response.ok) throw new Error(`服务端返回 ${response.status}`);
  return [];
}
