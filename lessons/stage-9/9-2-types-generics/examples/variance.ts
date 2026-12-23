// region code
const names: string[] = ['claude', 'gpt'];
const things: (string | number)[] = names;
things[1] = 42;
console.log(names);
console.log(names[1]!.toUpperCase());
// endregion code
