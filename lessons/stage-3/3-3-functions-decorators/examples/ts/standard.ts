// 标准装饰器（ECMAScript 提案）：接收原方法和 context，返回新函数时，方法就换成它
// region standard
type Method = (this: unknown, ...args: string[]) => string;

function logged(original: Method): Method {
  return function wrapper(...args) {
    return original.apply(this, args);
  };
}

function loggedKeepName(original: Method): Method {
  const wrapper: Method = function (...args) {
    return original.apply(this, args);
  };
  // name 是只读属性，直接赋值不行，要用 defineProperty
  Object.defineProperty(wrapper, 'name', { value: original.name });
  return wrapper;
}

function noted(original: Method, context: ClassMethodDecoratorContext): void {
  void [original, context]; // 只登记，不返回新函数
}

export class Tools {
  @logged
  search(query: string): string {
    return query;
  }

  @loggedKeepName
  summarize(text: string): string {
    return text;
  }

  @noted
  translate(text: string): string {
    return text;
  }
}
// endregion standard
