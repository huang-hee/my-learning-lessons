import { compareVersions } from '../solution/src/version.ts';

// #region compare
const byText = (next, now) => next > now;
const byFloat = (next, now) => Number.parseFloat(next) > Number.parseFloat(now);
const byPart = (next, now) => compareVersions(next, now) > 0;

for (const [now, next] of [
  ['1.8.0', '1.9.0'],
  ['1.9.0', '1.10.0'],
  ['1.9.0', '1.9.1'],
]) {
  console.log(
    `${now} → ${next}  按文字 ${byText(next, now)}，按小数 ${byFloat(next, now)}，逐段 ${byPart(next, now)}`,
  );
}
// #endregion compare
