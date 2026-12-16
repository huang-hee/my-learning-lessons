// region fetch
/** 请求一个关键词的搜索建议。开发服务器提供 /api/suggestions，判题时换成假的 fetch。 */
export async function fetchSuggestions(query: string): Promise<string[]> {
  const response = await fetch(`/api/suggestions?q=${encodeURIComponent(query)}`);
  if (!response.ok) throw new Error(`加载建议失败：服务端返回 ${response.status}`);
  return (await response.json()) as string[];
}
// endregion fetch
