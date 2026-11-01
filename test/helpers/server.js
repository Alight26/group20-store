// Shared test helpers: start the real app on a free port with an in-memory database,
// and a tiny "browser" that remembers cookies between requests.

// Must be set before app.js (and db/index.js) are loaded.
process.env.DB_PATH = ':memory:';

const { once } = require('node:events');
const app = require('../../app');
const db = require('../../db');

async function startServer() {
  const server = app.listen(0);
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  async function close() {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
  return { base, close };
}

// Like a browser tab: keeps cookies, does not follow redirects (so tests can check them).
function createClient(base) {
  const cookies = {};

  async function request(path, { method = 'GET', form, headers: extraHeaders = {} } = {}) {
    const headers = { ...extraHeaders };
    const cookieHeader = Object.entries(cookies)
      .map(([name, value]) => `${name}=${value}`)
      .join('; ');
    if (cookieHeader) headers.cookie = cookieHeader;

    let body;
    if (form) {
      headers['content-type'] = 'application/x-www-form-urlencoded';
      body = new URLSearchParams(form).toString();
    }

    const res = await fetch(base + path, { method, headers, body, redirect: 'manual' });
    const setCookies = res.headers.getSetCookie();
    for (const line of setCookies) {
      const pair = line.split(';')[0];
      const name = pair.slice(0, pair.indexOf('='));
      const value = pair.slice(pair.indexOf('=') + 1);
      const expired = /expires=Thu, 01 Jan 1970/i.test(line) || /max-age=0/i.test(line);
      if (expired || value === '') delete cookies[name];
      else cookies[name] = value;
    }
    return { status: res.status, location: res.headers.get('location'), setCookies, html: await res.text() };
  }

  return { request, cookies };
}

// A form that passes every rule; tests change one field at a time.
function validForm(overrides = {}) {
  return {
    firstName: 'Ada',
    lastName: 'Lovelace',
    email: 'ada@example.com',
    password: 'Secret#123',
    confirmPassword: 'Secret#123',
    terms: 'on',
    ...overrides,
  };
}

module.exports = { startServer, createClient, validForm, db };
