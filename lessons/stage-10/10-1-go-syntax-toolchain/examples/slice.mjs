// region slice
const a = [10, 20, 30, 40];
const b = a.slice(0, 2);
b[0] = 99;
b.push(77);
console.log('a =', a, 'b =', b);
// endregion slice
