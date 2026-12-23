import type { ReferenceState } from '../ui/composer/types.ts';

export interface CheckedReference {
  id: string;
  state: ReferenceState;
  /** 现在的名字，文档改名之后和标签不同 */
  label: string;
}

async function getJson(url: string, signal?: AbortSignal): Promise<unknown> {
  const response = await fetch(url, signal ? { signal } : {});
  if (!response.ok) throw new Error(`请求失败：${response.status}`);
  return response.json();
}

/** 问服务端这些引用现在还能不能用 */
export async function checkReferences(ids: string[]): Promise<CheckedReference[]> {
  if (ids.length === 0) return [];
  const query = new URLSearchParams(ids.map((id) => ['id', id]));
  return (await getJson(`/api/references?${query}`)) as CheckedReference[];
}

export interface CityLimit {
  city: string;
  nightlyLimitYuan: number;
}

export async function searchCityLimits(keyword: string, signal: AbortSignal) {
  const query = new URLSearchParams({ q: keyword });
  return (await getJson(`/api/city-limits?${query}`, signal)) as CityLimit[];
}
