import {
  audit,
  complete,
  injectFailure,
  recordMetric,
  recordPublish,
  rollback,
  startRehearsal,
} from './rehearsal.ts';

let record = startRehearsal({ id: 'demo-1', owner: 'release-bot', version: '2026.12.1' });
record = recordPublish(record, 'release --version 2026.12.1', '2026-12-21T09:00:00Z');
record = recordMetric(record, 'error_rate', 0.01, '2026-12-21T09:02:00Z');
record = injectFailure(record, 'api', 'latency above threshold', '2026-12-21T09:03:00Z');
record = rollback(record, '2026.12.0', '2026-12-21T09:04:00Z');
record = complete(record, '2026-12-21T09:05:00Z');
console.log(JSON.stringify({ record, audit: audit(record) }, null, 2));
