/** 页面上会叠在一起的两种颜色，和这一对最低要到多少 */
export const contrastPairs: { front: string; back: string; min: number; use: string }[] = [
  { front: '--ink', back: '--paper', min: 4.5, use: '正文' },
  { front: '--ink', back: '--surface', min: 4.5, use: '卡片正文' },
  { front: '--muted-text', back: '--paper', min: 4.5, use: '次要文字' },
  { front: '--muted-text', back: '--surface', min: 4.5, use: '卡片次要文字' },
  { front: '--error-text', back: '--surface', min: 4.5, use: '错误提示' },
  { front: '--action-text', back: '--action-bg', min: 4.5, use: '主按钮' },
  { front: '--action-text', back: '--action-hover', min: 4.5, use: '主按钮悬停' },
  { front: '--danger-text', back: '--danger-bg', min: 4.5, use: '危险按钮' },
  { front: '--note-text', back: '--note-bg', min: 4.5, use: '气泡和消息' },
  { front: '--field-line', back: '--surface', min: 3, use: '输入框边框' },
  { front: '--focus-ring', back: '--paper', min: 3, use: '焦点环' },
  { front: '--focus-ring', back: '--surface', min: 3, use: '卡片里的焦点环' },
];
