import { recordMetric, recordPublish, startRehearsal } from './rehearsal.ts';
let record = startRehearsal({ id: 'demo-1', owner: 'release-bot', version: '2026.12.1' });
record = recordPublish(record, 'release --version 2026.12.1', '2026-12-21T09:00:00Z');
record = recordMetric(record, 'error_rate', 0.01, '2026-12-21T09:02:00Z');
console.log(JSON.stringify(record, null, 2));
