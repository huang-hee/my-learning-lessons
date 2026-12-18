import { readFileSync, writeFileSync } from 'node:fs';

const versions = JSON.parse(
  readFileSync(new URL('./policy-versions.json', import.meta.url), 'utf8'),
);
const latest = versions.reduce((current, candidate) =>
  current.version > candidate.version ? current : candidate,
);

writeFileSync(new URL('./policy.json', import.meta.url), JSON.stringify(latest));
