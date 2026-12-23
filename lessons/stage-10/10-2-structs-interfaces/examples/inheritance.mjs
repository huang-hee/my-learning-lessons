// region code
class Logger {
  constructor(prefix) {
    this.prefix = prefix;
  }
  info(text) {
    console.log(this.prefix, text);
  }
  start() {
    this.info('启动');
  }
}

class Worker extends Logger {
  info(text) {
    super.info(`worker 7：${text}`);
  }
}

new Worker('[继承]').start();
// endregion code
