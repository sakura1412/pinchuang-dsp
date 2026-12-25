import test from 'node:test';
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createTeamServer } from './server.mjs';
import { fresh,v4Init } from './model.mjs';

const secret = () => randomBytes(24).toString('base64url');
const account = {
  type: 'account', name: '测试账户', client: '山野户外', media: '巨量引擎',
  code: '123456', owner: 'zy', cap: 10000
};

async function fixture(t, publicOrigin = '') {
  const dir = mkdtempSync(join(tmpdir(), 'pcdsp-test-'));
  let server, port;
  async function start() {
    server = createTeamServer({ dataDir: dir, origin: publicOrigin });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    port = server.address().port;
  }
  async function stop() {
    if (server?.listening) await new Promise(resolve => server.close(resolve));
  }
  t.after(async () => {
    await stop();
    rmSync(dir, { recursive: true, maxRetries: 5, retryDelay: 150 });
  });
  await start();
  function cli(args, password, code = 0) {
    const result = spawnSync(process.execPath, ['server.mjs', ...args], {
      cwd: import.meta.dirname, env: { ...process.env, DSP_DATA_DIR: dir, DSP_ORIGIN: '' },
      input: password ? password + '\n' : '', encoding: 'utf8', timeout: 20000, windowsHide: true
    });
    assert.equal(result.status, code, result.stderr || result.error?.message);
    return result.stdout;
  }
  function user(name, role) {
    const password = secret();
    cli(['user', name, role, '--all'], password);
    return { name, password };
  }
  function call(path, body, cookie, headers = {}) {
    const origin = publicOrigin || 'http://127.0.0.1:' + port;
    const h = { host: new URL(origin).host, ...headers };
    if (cookie) h.cookie = cookie;
    const post = body !== undefined;
    if (post) {
      if (!('origin' in h)) h.origin = origin;
      if (h.origin === null) delete h.origin;
      h['content-type'] ??= 'application/json';
    }
    return new Promise((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port, path, headers: h,
        method: post ? 'POST' : 'GET', agent: false }, async res => {
        try {
          let text = '';
          for await (const part of res.setEncoding('utf8')) text += part;
          const value = res.headers['content-type'].startsWith('application/json') ? JSON.parse(text) : text;
          if (res.statusCode >= 400) assert.match(value.error, /[\u4e00-\u9fff]/u);
          const setCookie = res.headers['set-cookie']?.[0];
          resolve({ code: res.statusCode, value, headers: res.headers, setCookie, cookie: setCookie?.split(';')[0] });
        } catch (error) { reject(error); }
      });
      req.on('error', reject);
      req.end(post ? (typeof body === 'string' ? body : JSON.stringify(body)) : undefined);
    });
  }
  async function login(credentials) {
    const response = await call('/api/login', credentials);
    assert.equal(response.code, 200, response.value.error);
    return response;
  }
  const change = (cookie, version, action) => call('/api/action', { version, action }, cookie);
  const state = cookie => call('/api/state', undefined, cookie);
  return { dir, cli, user, call, login, change, state, restart: async () => { await stop(); await start(); } };
}

test('团队入口仅发送一次性脚本许可，不向浏览器公开服务代码或数据库', async t => {
  const { call } = await fixture(t);
  const first = await call('/');
  const second = await call('/index.html?fresh=1');
  for (const response of [first, second]) {
    assert.equal(response.code, 200);
    assert.equal(response.headers['cache-control'], 'no-store');
    const html = response.value;
    assert.ok(html.includes('<meta name="pc-mode" content="team">'));
    assert.ok(html.includes("connect-src 'self'"));
    assert.ok(html.includes("frame-src 'self'"));
    assert.ok(!html.includes("script-src 'unsafe-inline'"));
    const nonce = html.match(/<script nonce="([^"]+)">/)?.[1];
    assert.ok(nonce && html.includes("script-src 'nonce-" + nonce + "'"));
  }
  assert.notEqual(first.value.match(/nonce="([^"]+)"/)[1], second.value.match(/nonce="([^"]+)"/)[1]);
  for (const path of ['/server.mjs', '/model.mjs', '/team.sqlite', '/..%2findex.html']) {
    assert.equal((await call(path)).code, 404);
  }
});

test('拒绝匿名、跨站、非 JSON 和超限请求，限制登录失败频率，退出即撤销', async t => {
  const { state, call, user, login, cli } = await fixture(t);
  assert.equal((await state()).code, 401);
  assert.equal((await state('pcdsp=bad')).code, 401);
  assert.equal((await call('/api/action', { version: 0, action: account })).code, 401);
  assert.equal((await call('/api/login', {}, null, { origin: null })).code, 403);
  assert.equal((await call('/api/login', {}, null, { origin: 'https://example.invalid' })).code, 403);
  assert.equal((await call('/api/state', undefined, null, { host: 'example.invalid' })).code, 403);
  assert.equal((await call('/api/login', {}, null, { 'content-type': 'text/plain' })).code, 415);
  assert.equal((await call('/api/login', '{')).code, 400);
  assert.equal((await call('/api/login', { password: 'x'.repeat(8192) })).code, 413);
  cli(['user', 'zy', 'operator'], 'short', 1);
  cli(['user', 'zy', 'invalid-role'], secret(), 1);
  const credentials = user('zy', 'operator');
  assert.equal((await call('/api/login', { name: 'zy', password: secret() })).code, 401);
  const { value, cookie, setCookie } = await login(credentials);
  assert.deepEqual(value, { user: { name: 'zy', role: 'operator' }, version: 0, data: v4Init(fresh()) });
  assert.match(setCookie, /^pcdsp=[A-Za-z0-9_-]{43}; Path=\/; HttpOnly; SameSite=Strict; Max-Age=28800$/);
  assert.equal((await call('/api/action', { version: 0, action: account }, cookie,
    { origin: 'https://example.invalid' })).code, 403);
  assert.equal((await call('/api/logout', {}, cookie, { origin: 'null' })).code, 403);
  assert.deepEqual((await state(cookie)).value, value);
  const logout = await call('/api/logout', {}, cookie);
  assert.deepEqual(logout.value, { ok: true });
  assert.match(logout.setCookie, /Max-Age=0/);
  assert.equal((await state(cookie)).code, 401);
  for (let i = 0; i < 5; i++) assert.equal((await call('/api/login', { name: 'other', password: secret() })).code, 401);
  assert.equal((await call('/api/login', { name: 'other', password: secret() })).code, 429);
  assert.ok(!cli(['events']).includes(credentials.password));
});

test('并发写入、导入回滚、角色权限、自批限制、跨重启持久化及账号停用', async t => {
  const { cli, call, user, login, change, state, restart } = await fixture(t);
  const alice = user('zy', 'operator');
  const op = (await login(alice)).cookie;
  const viewer = (await login(user('只读', 'viewer'))).cookie;
  const reviewer = (await login(user('review', 'reviewer'))).cookie;
  assert.equal((await call('/api/action', { version: 0, user: { name: 'zy', role: 'operator' },
    action: account }, viewer)).code, 403);
  assert.equal((await change(reviewer, 0, account)).code, 403);
  assert.equal((await change(op, '0', account)).code, 400);
  const results = await Promise.all([change(op, 0, account), change(op, 0, { ...account, code: '234567' })]);
  assert.deepEqual(results.map(r => r.code).sort(), [200, 409]);
  const first = (await state(viewer)).value;
  assert.equal(first.version, 1);
  assert.equal(first.data.accounts.length, 1);
  assert.equal(first.data.audit[0].by, 'zy');
  const id = first.data.accounts[0].id;
  const row = { account: id, date: '2024-03-05', campaign: 'A1', name: '测试日报', spend: 20.2,
    impressions: 500, clicks: 15, conversions: 1 };
  const batch = { type: 'import', file: '测试.csv', rows: [row] };
  const invalid = { ...batch, rows: [row, { ...row, campaign: 'A2', clicks: 501 }] };
  assert.equal((await change(op, 1, invalid)).code, 400);
  assert.deepEqual((await state(viewer)).value, first);
  assert.equal((await change(op, 1, batch)).code, 200);
  const budget = await change(op, 2, { type: 'budget', account: id, cap: 12345, reason: '调高月预算' });
  assert.equal(budget.code, 200);
  const decision = { type: 'decision', id: budget.value.data.requests[0].id, approve: true, comment: '同意' };
  assert.equal((await change(op, 3, decision)).code, 403);
  const promoted = user('zy', 'reviewer');
  assert.equal((await state(op)).code, 401);
  assert.equal((await call('/api/login', alice)).code, 401);
  const self = (await login(promoted)).cookie;
  assert.equal((await change(self, 3, decision)).code, 403);
  const approved = await change(reviewer, 3, decision);
  assert.equal(approved.code, 200);
  assert.equal(approved.value.version, 4);
  assert.equal(approved.value.data.accounts[0].cap, 12345);
  assert.equal(approved.value.data.requests[0].closedBy, 'review');
  assert.equal(approved.value.data.audit.length, 4);
  await restart();
  const restored = await state(viewer);
  assert.equal(restored.code, 200);
  assert.deepEqual(restored.value.data, approved.value.data);
  assert.equal(restored.value.data.rows[0].spend, 20.2);
  cli(['disable', promoted.name]);
  assert.equal((await state(self)).code, 401);
  assert.equal((await call('/api/login', promoted)).code, 401);
  assert.match(cli(['users']), /review/);
  assert.match(cli(['events']), /zy/);
});

test('反代模式校验公开域名、签发 Secure Cookie 并检查服务端过期时间', async t => {
  const origin = 'https://dsp.example.invalid';
  const { dir, user, login, call, state } = await fixture(t, origin);
  const credentials = user('zy', 'operator');
  assert.equal((await call('/api/login', credentials, null, { host: '127.0.0.1' })).code, 403);
  assert.equal((await call('/api/login', credentials, null, { origin: 'http://dsp.example.invalid' })).code, 403);
  const session = await login(credentials);
  assert.match(session.setCookie, /^__Host-pcdsp=.*; Secure$/);
  assert.equal((await state(session.cookie)).code, 200);
  const db = new DatabaseSync(join(dir, 'team.sqlite'));
  try {
    db.exec('UPDATE sessions SET expires=0');
  } finally { db.close(); }
  assert.equal((await state(session.cookie)).code, 401);
  assert.throws(() => createTeamServer({ dataDir: dir, origin: 'http://example.invalid' }), /HTTPS/);
});

test('新成员默认不可见，管理员分配账户后旧会话失效，跨账户读写隔离',async t=>{
 const {user,login,change,cli,state}=await fixture(t);
 const admin=await login(user('主管','admin'));
 const staff={name:'运营甲',password:secret()};cli(['user',staff.name,'operator'],staff.password);
 const before=await login(staff);const a1=await change(admin.cookie,0,account);
 const a2=await change(admin.cookie,1,{...account,code:'222',name:'对照账户',client:'其他客户'});
 assert.equal(a1.code,200);assert.equal(a2.code,200);
 const [visible,other]=a2.value.data.accounts;
 assert.deepEqual((await state(before.cookie)).value.data.accounts,[]);
 const perm={type:'member',role:'operator',name:staff.name,unit:'运营部',ids:[visible.id],clients:[],all:false,enabled:true};
 const granted=await change(admin.cookie,2,perm);assert.equal(granted.code,200);
 assert.equal((await state(before.cookie)).code,401);
 const after=await login(staff);assert.deepEqual(after.value.data.accounts.map(x=>x.id),[visible.id]);assert.equal(after.value.data.customers.length,1);
 const changeGroup=account=>change(after.cookie,3,{type:'bucket',account,bucket:'获客组'});
 assert.equal((await changeGroup(other.id)).code,403);
 assert.equal((await changeGroup(visible.id)).code,200);
 const freshView=(await state(after.cookie)).value.data;assert.equal(freshView.staff.length,0);assert.ok(freshView.audit.every(x=>x.account===visible.id))
});

