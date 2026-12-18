export async function loadAudit() {
  const { default: auditRows } = await import('./audit.tsv?raw');
  return auditRows;
}
