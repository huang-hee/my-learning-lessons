function parseNights(text) {
  const nights = Number(text);
  if (!Number.isInteger(nights)) {
    throw new Error('晚数必须是整数', { cause: new TypeError(`看不懂「${text}」`) });
  }
  return nights;
}

function check(nights) {
  return parseNights(nights) * 650;
}

try {
  console.log(check('2'));
  console.log(check('两晚'));
} catch (error) {
  console.log(`${error.message}，原因：${error.cause.message}`);
}
