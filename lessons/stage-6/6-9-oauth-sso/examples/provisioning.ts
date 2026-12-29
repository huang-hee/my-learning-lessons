// 第一次登录自动建号、组对应到角色、停用。只用内存里的 Map 说明规则，真实系统是一张表
interface Claims {
  iss: string;
  sub: string;
  email: string;
  groups: string[];
}
interface Account {
  id: string;
  email: string;
  role: 'reader' | 'approver';
  disabled: boolean;
}

const accounts = new Map<string, Account>();

// #region provision
const roleOfGroup: Record<string, Account['role']> = { 'finance-managers': 'approver' };

function provision(claims: Claims): Account | null {
  // 主键是「签发者 + 主体标识」，邮箱只是会变的资料
  const key = JSON.stringify([claims.iss, claims.sub]);
  const account = accounts.get(key) ?? {
    id: `usr_${accounts.size + 1}`,
    email: '',
    role: 'reader',
    disabled: false,
  };
  accounts.set(key, account);
  if (account.disabled) return null;
  account.email = claims.email;
  // 每次登录都重算：在身份方被移出组的人，下次登录就没有这个角色了。没对上的组给最低权限
  account.role = claims.groups.map((group) => roleOfGroup[group]).find(Boolean) ?? 'reader';
  return account;
}
// #endregion provision

const iss = 'https://sso.example.com';
const show = (label: string, account: Account | null) =>
  console.log(`${label} → ${account ? `${account.id} ${account.email} ${account.role}` : '拒绝'}`);

// #region story
const li = { iss, sub: 'u-1001', email: 'li@example.com', groups: ['finance-managers'] };
show('李雷第一次登录，在财务经理组', provision(li));
show('李雷改了邮箱、调离财务', provision({ ...li, email: 'lilei@example.com', groups: ['staff'] }));
// 李雷离职，邮箱 li@example.com 给了新来的李梅
const mei = { iss, sub: 'u-2002', email: 'li@example.com', groups: ['staff'] };
show('李梅用李雷用过的邮箱登录', provision(mei));
accounts.get(JSON.stringify([iss, 'u-1001']))!.disabled = true;
show('李雷被停用后再登录', provision(li));
// #endregion story

const byEmail = new Map([['li@example.com', 'usr_1（李雷的账号）']]);
console.log(`如果拿邮箱当主键，李梅登录后得到：${byEmail.get(mei.email)}`);
