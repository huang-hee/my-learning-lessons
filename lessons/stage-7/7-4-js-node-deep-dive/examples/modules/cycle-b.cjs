// eslint-disable-next-line @typescript-eslint/no-require-imports
const a = require('./cycle-a.cjs');
exports.seen = { name: a.name, late: a.late };
