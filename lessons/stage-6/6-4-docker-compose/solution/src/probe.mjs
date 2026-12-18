import { pathToFileURL } from 'node:url';

// #region probe
/** @param {string} url */
export async function probe(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(1500) });
    await response.body?.cancel();
    return response.ok;
  } catch {
    return false;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const port = process.env.PORT ?? '8080';
  const path = process.argv[2] ?? '/readyz';
  process.exitCode = (await probe(`http://127.0.0.1:${port}${path}`)) ? 0 : 1;
}
// #endregion probe
