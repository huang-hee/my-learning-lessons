import { mkdirSync, writeFileSync } from 'node:fs';
import { kindText } from './case.ts';
import { plan } from './plan.ts';
import { renderPlan } from './render.ts';

const out = new URL('../out/', import.meta.url);
mkdirSync(out, { recursive: true });
writeFileSync(new URL('验证计划.md', out), renderPlan('报修缺项核对', plan, kindText));
console.log('写好了 out/验证计划.md');
