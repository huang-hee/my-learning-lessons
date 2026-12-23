for (const raw of ['4', '0', '四']) {
  try {
    console.log(`"${raw}" →`, report(raw));
  } catch (error) {
    console.log(`"${raw}" → 接住了：${error.message}`);
  }
}

// region report
function report(raw) {
  const people = parse(raw);
  const each = split(1200, people);
  return `每人 ${each} 元`;
}
// endregion report

function parse(raw) {
  const value = Number(raw);
  if (!Number.isInteger(value)) throw new Error(`"${raw}" 不是整数`);
  return value;
}

function split(total, people) {
  if (people === 0) throw new Error('人数不能是 0');
  return total / people;
}
