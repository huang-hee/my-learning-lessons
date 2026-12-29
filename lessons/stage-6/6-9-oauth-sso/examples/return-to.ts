// 登录后回到原页面：几种写法各跳到哪里
import { safeReturnTo } from '../solution/src/return-to.ts';

const origin = 'https://travel.example.com';

/** 只看开头是不是斜杠：常见的错误写法 */
const naive = (value: string) => (value.startsWith('/') ? value : '/me');
/** 浏览器收到 Location 之后真正会打开的主机 */
const landsOn = (location: string) => new URL(location, origin).host;

for (const value of [
  '/policy?city=hangzhou',
  'https://evil.example/login',
  '//evil.example/login',
  '/\\evil.example/login',
  '/.//evil.example/login',
]) {
  const safe = safeReturnTo(value, origin, '/me');
  console.log(value);
  console.log(`   只看第一个字符：打开 ${landsOn(naive(value))}`);
  console.log(`   safeReturnTo：${safe}，打开 ${landsOn(safe)}`);
}
