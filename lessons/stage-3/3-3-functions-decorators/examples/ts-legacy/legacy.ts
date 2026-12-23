// 旧的实验性装饰器（tsconfig 里开 experimentalDecorators）：改写属性描述符
// region legacy
function logged(target: object, key: string, descriptor: PropertyDescriptor): void {
  const original = descriptor.value as (...args: string[]) => string;
  descriptor.value = function wrapper(...args: string[]) {
    return original.apply(this, args);
  };
}

export class Tools {
  @logged
  search(query: string): string {
    return query;
  }
}
// endregion legacy
