## 2.0.0

### 不兼容的改动

- 删除了 `read()`，1.1 起已标记弃用。换成 `document()`：
  - 原来：`client.read('travel', 'expense-policy', 1)`
  - 现在：`client.document({ kbId: 'travel', docId: 'expense-policy', version: 1 })`
