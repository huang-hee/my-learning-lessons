import { Pool, type PoolClient } from 'pg';

/** 按连接地址建一个连接池。地址原样使用，不自己拼主机、端口和库名 */
export function createPool(url: string, options: { max?: number } = {}): Pool {
  const pool = new Pool({ connectionString: url, max: options.max ?? 10 });
  // 池里空闲的连接被服务端断开时，连接池会发 error 事件；没人监听的话整个进程会退出
  pool.on('error', (error) => {
    console.error('数据库连接池里的空闲连接出错：', error.message);
  });
  return pool;
}

// region with-client
/**
 * 从池里借一条连接执行 work，结束后一定还回去，不论 work 成功还是抛错。
 * 只在要用同一条连接连着执行几条语句时才需要；单条查询直接用 pool.query，它会自己借还。
 */
export async function withClient<T>(
  pool: Pool,
  work: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  let failed = false;
  try {
    return await work(client);
  } catch (error) {
    failed = true;
    throw error;
  } finally {
    // 出错时连接可能已经断了、只是还没察觉，release(true) 让连接池销毁它，不借给下一个人
    client.release(failed);
  }
}
// endregion with-client
