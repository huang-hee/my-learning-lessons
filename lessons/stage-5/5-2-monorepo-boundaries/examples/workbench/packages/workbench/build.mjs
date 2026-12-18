import { mkdirSync, writeFileSync } from 'node:fs';
import { getPolicy } from '@desk/policy';
import { draftNotice } from './src/index.mjs';

const notice = draftNotice(getPolicy());
mkdirSync('dist', { recursive: true });
writeFileSync('dist/index.mjs', `export const notice = ${JSON.stringify(notice)};\n`);
