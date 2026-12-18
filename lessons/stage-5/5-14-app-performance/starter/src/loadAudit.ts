import auditRows from './audit.tsv?raw';

export function loadAudit() {
  return Promise.resolve(auditRows);
}
