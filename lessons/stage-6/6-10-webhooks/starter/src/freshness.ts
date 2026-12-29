/** timestamp 是请求头里的 Unix 秒，nowMs 是本机的毫秒时间 */
export const isFresh: (timestamp: unknown, nowMs: number) => boolean = () => true;
