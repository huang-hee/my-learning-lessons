// 同一个网址，按浏览器的规则解析出来的域名。
console.log(
  '浏览器读出的域名：',
  new URL('https://collect.example.net\\@docs.example.com/').hostname,
);
