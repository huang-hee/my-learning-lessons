exports.name = 'a';
// eslint-disable-next-line @typescript-eslint/no-require-imports
exports.seen = require('./cycle-b.cjs').seen;
exports.late = '加载完才有';
