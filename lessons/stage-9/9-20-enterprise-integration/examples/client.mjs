// 一个最简单的浏览器：记住 Cookie，在假的登录页上替你选好用户。
export class Client {
  #site;
  #cookies = new Map();
  #csrf;

  constructor(site, user) {
    this.#site = site;
    this.user = user;
  }

  async get(url) {
    return this.#send(url, {});
  }

  async post(url, body, headers = {}) {
    const csrf = this.#csrf ? { [this.#csrf.headerName]: this.#csrf.token } : {};
    return this.#send(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...csrf, ...headers },
      body: JSON.stringify(body),
    });
  }

  /** 返回最后一步的响应。没成功时可以看到停在哪里。 */
  async login() {
    const start = await this.get('/oauth2/authorization/company');
    const chosen = await fetch(`${start.location}&user=${this.user}`, { redirect: 'manual' });
    const back = await this.get(chosen.headers.get('location').replace(this.#site(), ''));
    const me = await this.get('/api/me');
    this.#csrf = me.json?.csrf;
    return back;
  }

  async submit(ticketId, title, key = crypto.randomUUID()) {
    return this.post('/api/approvals', { ticketId, title }, { 'Idempotency-Key': key });
  }

  async decide(id, decision) {
    return this.post(`/api/approvals/${id}/decision`, { decision });
  }

  async #send(url, options) {
    const cookie = [...this.#cookies].map(([name, value]) => `${name}=${value}`).join('; ');
    const response = await fetch(this.#site() + url, {
      ...options,
      headers: { ...options.headers, cookie },
      redirect: 'manual',
    });
    for (const line of response.headers.getSetCookie()) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(line);
      this.#cookies.set(name, value);
    }
    const text = await response.text();
    const isJson = response.headers.get('content-type')?.includes('json');
    return {
      status: response.status,
      location: response.headers.get('location'),
      text,
      json: isJson ? JSON.parse(text) : undefined,
    };
  }
}
