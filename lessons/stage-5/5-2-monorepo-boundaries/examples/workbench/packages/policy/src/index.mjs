const policy = { kbId: 'travel', docId: 'expense-policy', version: 2, nightlyLimit: 650 };

export function getPolicy() {
  return { ...policy };
}
