// 故障演练。先把当前目录的工程打成 jar，再一幕一幕地走；写上名字就只走那几幕。
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { Client } from './client.mjs';
import { run, startStack } from './stack.mjs';

const drills = { flow, concurrent, webhook, outage, idp, restart, denied };
const chosen = process.argv.slice(2);
const unknown = chosen.filter((name) => !(name in drills));
if (unknown.length > 0) {
  console.error(`没有这一幕：${unknown.join('、')}。可以写 ${Object.keys(drills).join('、')}`);
  process.exit(2);
}

const built = await run('mvn', ['-B', '-q', '-ntp', '-DskipTests', 'clean', 'package']);
if (built !== 0) process.exit(built);

// 时限都调短，几秒钟就能看完
const SETTINGS = {
  BRIDGE_ENTERPRISE_TIMEOUT: '300ms',
  BRIDGE_ENTERPRISE_RETRY_DELAY: '200ms',
  BRIDGE_ENTERPRISE_BREAKER_OPEN: '1s',
};
let stack;
try {
  stack = await startStack({ settings: SETTINGS });
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
const { enterprise } = stack;
const site = () => stack.site;
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.once(signal, () => stack.stop().then(() => process.exit(130)));
}

const people = {};
async function login(...names) {
  for (const name of names) {
    people[name] = new Client(site, name);
    await people[name].login();
  }
}

/** 等到 check 返回真值，最多 15 秒。 */
async function until(check) {
  for (let i = 0; i < 150; i++) {
    const value = await check();
    if (value) return value;
    await sleep(100);
  }
  throw new Error('等了 15 秒还没有等到');
}

const show = (name, answer) => console.log(`  ${name} → ${answer.status} ${brief(answer)}`);

/** 出错看 error.code，成功看两个状态。 */
function brief({ json, text }) {
  if (json?.error) return json.error.code;
  if (json?.duplicate !== undefined) return `duplicate=${json.duplicate}`;
  if (json?.status) return `status=${json.status} syncStatus=${json.syncStatus}`;
  return text;
}

const read = async (id) => (await people.ada.get(`/api/approvals/${id}`)).json;
const synced = (id, status) => until(async () => (await read(id)).syncStatus === status);

async function printAudit(id) {
  const { json } = await people.ada.get(`/api/approvals/${id}/audit`);
  for (const { actor, action, detail } of json) {
    console.log(`  ${actor.padEnd(10)} ${action.padEnd(21)} ${detail}`.trimEnd());
  }
}

// region flow
async function flow() {
  console.log('一次申请从提交到办结');
  show('没登录就提交', await new Client(site, 'ada').submit('WO-1001', '上海住宿超标复核'));
  await login('ada', 'bob');
  const created = await people.ada.submit('WO-1001', '上海住宿超标复核');
  const { id } = created.json;
  show('ada 提交', created);
  show('ada 批准自己的', await people.ada.decide(id, 'APPROVED'));
  show('bob 批准', await people.bob.decide(id, 'APPROVED'));
  await synced(id, 'completed');
  show('过一会儿再看', await people.ada.get(`/api/approvals/${id}`));
  console.log('审计：');
  await printAudit(id);
}
// endregion flow

// region concurrent
async function concurrent() {
  console.log('两个批准人同时处理同一张申请，来 50 次');
  await login('ada', 'bob', 'carol');
  const tally = {};
  for (let i = 0; i < 50; i++) {
    const { id } = (await people.ada.submit('WO-1002', `第 ${i} 张`)).json;
    const answers = await Promise.all([
      people.bob.decide(id, 'APPROVED'),
      people.carol.decide(id, 'REJECTED'),
    ]);
    const outcome = answers.map(({ status }) => status).join(' 和 ');
    tally[outcome] = (tally[outcome] ?? 0) + 1;
  }
  for (const [outcome, times] of Object.entries(tally).sort()) {
    console.log(`  bob 和 carol 分别得到 ${outcome}：${times} 次`);
  }
}
// endregion concurrent

// region webhook
async function webhook() {
  console.log('伪造、过期、重放、乱序的回调');
  enterprise.callbacks = 0;
  await login('ada', 'bob');
  const { id } = (await people.ada.submit('WO-1003', '机票改签')).json;
  await people.bob.decide(id, 'APPROVED');
  await synced(id, 'accepted');
  const { externalId } = await read(id);
  const done = {
    eventId: 'ent_done',
    approvalId: id,
    externalId,
    status: 'COMPLETED',
    sequence: 2,
  };
  const send = async (name, ...args) => {
    show(name, await enterprise.callback(...args));
  };
  await send('用另一把密钥签名', done, { secret: 'guess' });
  const forged = JSON.stringify({ ...done, externalId: 'INC-999' });
  await send('签名以后改了单号', done, { body: forged });
  await send('6 分钟前的时间戳', done, { shift: -360 });
  await send('正常的一次', done);
  await send('原样重放', done);
  await send('再重放', done);
  await send('同一个编号，换了内容', { ...done, sequence: 3 });
  const late = { ...done, eventId: 'ent_late', status: 'ACCEPTED', sequence: 1 };
  await send('迟到的「已受理」', late);
  await synced(id, 'completed');
  await sleep(500);
  show('最后', await people.ada.get(`/api/approvals/${id}`));
  await printAudit(id);
  enterprise.callbacks = 1;
}
// endregion webhook

// region outage
async function outage() {
  console.log('企业系统停机 40 秒');
  for (const failures of ['1000', '3']) {
    console.log(failures === '3' ? '连着失败 3 次就熔断' : '不熔断');
    await stack.stopApp();
    await stack.startApp({ BRIDGE_ENTERPRISE_BREAKER_FAILURES: failures });
    await login('ada', 'bob');
    enterprise.mode = 'hang';
    enterprise.calls.length = 0;
    const ids = [];
    for (let i = 0; i < 6; i++) {
      const { id } = (await people.ada.submit('WO-1004', `停机期间的第 ${i + 1} 张`)).json;
      const { status } = await people.bob.decide(id, 'APPROVED');
      if (status === 200) ids.push(id);
    }
    console.log(`  企业系统卡住了，批准仍然成功 ${ids.length} 张`);
    await sleep(20_000);
    enterprise.mode = 'error';
    await sleep(20_000);
    const { length } = enterprise.calls;
    console.log(`  前 20 秒不回答，后 20 秒返回 500，一共调用了 ${length} 次`);
    enterprise.mode = 'ok';
    await sleep(5000);
    const states = await Promise.all(ids.map(async (id) => (await read(id)).syncStatus));
    console.log(`  恢复 5 秒以后：${states.join('、')}`);
  }
}
// endregion outage

// region idp
async function idp() {
  console.log('身份提供方停机');
  await login('ada');
  await stack.stopIdp();
  show('已经登录的 ada 提交申请', await people.ada.submit('WO-1005', '停机时提交'));
  await stack.stopApp();
  await stack.startApp();
  console.log('  对接服务重启 → 启动成功');
  const start = await new Client(site, 'bob').get('/oauth2/authorization/company');
  const reason = await fetch(start.location).catch((error) => error.cause.code);
  console.log(`  新来的 bob 登录 → 跳转 ${start.status}，登录页打不开：${reason}`);
  await stack.startIdp();
  await login('bob');
  const me = await people.bob.get('/api/me');
  console.log(`  身份提供方恢复，换了新的签名密钥，bob 登录 → ${me.status} ${me.json.name}`);
}
// endregion idp

// region restart
async function restart() {
  console.log('批准以后、发出去之前，对接服务重启');
  await login('ada', 'bob');
  enterprise.mode = 'down';
  const { id } = (await people.ada.submit('WO-1006', '重启前批准')).json;
  show('bob 批准', await people.bob.decide(id, 'APPROVED'));
  await stack.stopApp();
  enterprise.mode = 'ok';
  await stack.startApp();
  show('重启以后，ada 原来的会话', await people.ada.get('/api/me'));
  await login('ada');
  await synced(id, 'completed');
  show('重新登录再看', await people.ada.get(`/api/approvals/${id}`));
  await printAudit(id);
}
// endregion restart

// region denied
async function denied() {
  console.log('企业系统不认我们的 API 密钥');
  await login('ada', 'bob');
  const approve = async (title) => {
    enterprise.calls.length = 0;
    const { id } = (await people.ada.submit('WO-1007', title)).json;
    show('bob 批准', await people.bob.decide(id, 'APPROVED'));
    await sleep(10_000);
    const { syncStatus } = await read(id);
    console.log(`  10 秒里被拒绝 ${enterprise.calls.length} 次，syncStatus=${syncStatus}`);
    return id;
  };

  console.log('对方出了错，密钥没有换：');
  enterprise.mode = 'denied';
  const first = await approve('对方出错时批准');
  console.log(`  /healthz → ${(await people.ada.get('/healthz')).json.enterprise}`);
  enterprise.mode = 'ok';
  await synced(first, 'completed');
  show('对方恢复，我们什么都没做', await people.ada.get(`/api/approvals/${first}`));
  await printAudit(first);

  console.log('对方换了新密钥，我们改了环境变量，没有重启：');
  enterprise.apiKey = randomUUID();
  stack.keys.ENTERPRISE_API_KEY = enterprise.apiKey;
  const second = await approve('换密钥时批准');
  await stack.stopApp();
  await stack.startApp();
  await login('ada');
  await synced(second, 'completed');
  show('重启以后', await people.ada.get(`/api/approvals/${second}`));
}
// endregion denied

let failure;
try {
  let number = 0;
  for (const name of chosen.length > 0 ? chosen : Object.keys(drills)) {
    process.stdout.write(`${number > 0 ? '\n' : ''}第 ${++number} 幕：`);
    await drills[name]();
  }
} catch (error) {
  failure = error;
  console.error(`  这一幕没有走完：${error.message}`);
}
await stack.stop();
process.exit(failure ? 1 : 0);
