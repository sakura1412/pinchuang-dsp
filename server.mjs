import { createServer } from 'node:http';
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, openSync, closeSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { promisify } from 'node:util';
import { fresh, apply, v4Init, visible4 } from './model.mjs';

const roles = ['admin','operator','reviewer','finance','viewer'];
const validName = /^[\p{L}\p{N}_.@-]{1,64}$/u;
const sessionSeconds = 8 * 3600;
const derive = promisify(scrypt);
const passwordHash = (password, salt) => derive(password.normalize('NFC'), salt, 32,
  { N: 2 ** 17, r: 8, p: 1, maxmem: 192 * 1024 * 1024 });
const tokenHash = token => createHash('sha256').update(token).digest();

function database(dir = process.env.DSP_DATA_DIR || resolve(homedir(), '.pinchuang-dsp')) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const path = resolve(dir, 'team.sqlite');
  closeSync(openSync(path, 'a', 0o600));
  const db = new DatabaseSync(path, { timeout: 5000 });
  db.exec(`
    PRAGMA journal_mode=WAL;
    PRAGMA synchronous=FULL;
    PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS users (
      name TEXT PRIMARY KEY, role TEXT NOT NULL CHECK(role IN ('operator','reviewer','viewer')),
      salt BLOB NOT NULL, verifier BLOB NOT NULL, disabled INTEGER NOT NULL DEFAULT 0
    ) STRICT;
    CREATE TABLE IF NOT EXISTS memberships (
      name TEXT PRIMARY KEY REFERENCES users(name), role TEXT NOT NULL, wide INTEGER NOT NULL DEFAULT 0
    ) STRICT;
    CREATE TABLE IF NOT EXISTS sessions (
      digest BLOB PRIMARY KEY, name TEXT NOT NULL REFERENCES users(name), expires INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS access_log (
      id INTEGER PRIMARY KEY, at TEXT NOT NULL, event TEXT NOT NULL, name TEXT NOT NULL, role TEXT
    ) STRICT;
    CREATE TABLE IF NOT EXISTS workspace (
      id INTEGER PRIMARY KEY CHECK(id=1), version INTEGER NOT NULL, data TEXT NOT NULL
    ) STRICT;
  `);
  db.prepare('INSERT OR IGNORE INTO workspace VALUES (1, 0, ?)').run(JSON.stringify(fresh()));
  return db;
}

// All callbacks here must be synchronous. Password derivation and request I/O happen outside.
function write(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}

function record(db, event, name, role = null) {
  db.prepare('INSERT INTO access_log(at,event,name,role) VALUES (?,?,?,?)')
    .run(new Date().toISOString(), event, name, role);
}

async function readPassword() {
  if (!process.stdin.isTTY) {
    let text = '';
    for await (const part of process.stdin.setEncoding('utf8')) {
      text += part;
      if (text.length > 1024) throw new Error('标准输入只接受一行密码。');
    }
    return text.replace(/\r?\n$/, '');
  }
  const silent = new Writable({ write(chunk, encoding, done) { done(); } });
  const input = createInterface({ input: process.stdin, output: silent, terminal: true, historySize: 0 });
  return new Promise((resolve, reject) => {
    let first;
    // Give Windows a turn to cancel the pending console read before restoring echo.
    const finish = () => {
      input.pause();
      setImmediate(() => input.close());
    };
    input.once('SIGINT', finish);
    input.once('close', () => reject(new Error('输入已取消，账号未变更。')));
    process.stderr.write('请输入新密码（15–256 个字符，输入不回显）');
    input.on('line', value => {
      process.stderr.write('\n');
      if (first === undefined) {
        first = value;
        process.stderr.write('请再次输入密码');
        return;
      }
      if (value === first) resolve(value);
      else reject(new Error('两次输入不同，账号未变更。'));
      finish();
    });
  });
}

async function manage(command, name, role, access) {
  if (!validName.test(name)) throw new Error('账号名限 1–64 个字母、数字或 . _ @ -。');
  let salt, verifier;
  if (command === 'user') {
    if (!roles.includes(role)) throw new Error('角色请填写 admin、operator、reviewer、finance 或 viewer。');
    const password = (await readPassword()).normalize('NFC');
    const length = [...password].length;
    if (length < 15 || length > 256 || !password.trim() || /[\r\n\0]/.test(password)) {
      throw new Error('密码必须为一行 15–256 个字符，不能全为空格。');
    }
    salt = randomBytes(16);
    verifier = await passwordHash(password, salt);
  }
  const db = database();
  try {
    const event = write(db, () => {
      const old = db.prepare('SELECT role FROM users WHERE name=?').get(name);
      if (command === 'user') {
        db.prepare(`INSERT INTO users(name,role,salt,verifier) VALUES (?,?,?,?)
          ON CONFLICT(name) DO UPDATE SET role=excluded.role, salt=excluded.salt,
          verifier=excluded.verifier, disabled=0`).run(name, ['admin','finance'].includes(role)?'operator':role, salt, verifier);
        db.prepare('INSERT OR REPLACE INTO memberships(name,role,wide) VALUES (?,?,?)').run(name,role,access==='--all'?1:0);
        const row=db.prepare('SELECT data FROM workspace WHERE id=1').get();
        const d=JSON.parse(row.data);
        if(d.staff?.some(m=>m.name===name)){
          d.staff=d.staff.filter(m=>m.name!==name);
          db.prepare('UPDATE workspace SET data=?, version=version+1 WHERE id=1').run(JSON.stringify(d));
        }
      } else {
        if (!old) throw new Error('账号不存在。');
        db.prepare('UPDATE users SET disabled=1 WHERE name=?').run(name);
      }
      db.prepare('DELETE FROM sessions WHERE name=?').run(name);
      const change = command === 'disable' ? '停用' : old ? '重设并启用' : '创建';
      record(db, change, name, role ?? old.role);
      return change;
    });
    console.log(`已${event}账号 ${name}。此前的会话已失效。`);
  } finally { db.close(); }
}

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function checkOrigin(req, publicOrigin) {
  const host = req.headers.host?.toLowerCase();
  const suffix = req.socket.localPort === 80 ? '' : ':' + req.socket.localPort;
  const allowed = publicOrigin ? [publicOrigin.host] : ['localhost' + suffix, '127.0.0.1' + suffix];
  const origin = publicOrigin?.origin ?? ('http://' + host);
  if (!allowed.includes(host) ||
      ((req.method === 'POST' || req.headers.origin !== undefined) && req.headers.origin !== origin)) {
    throw new RequestError(403, '请求来源不匹配，请从平台原地址访问。');
  }
}

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
async function readJson(req, maxBytes) {
  if (req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new RequestError(415, '请使用 application/json 提交。');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > maxBytes) {
      req.resume();
      throw new RequestError(413, '请求过大，请减少数据量后重试。');
    }
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
    if (isObject(body)) return body;
  } catch { /* Send the same message for malformed UTF-8 and invalid JSON. */ }
  throw new RequestError(400, '请求应为有效的 JSON 对象。');
}

async function teamPage() {
  let html = await readFile(new URL('./index.html', import.meta.url), 'utf8');
  const nonce = randomBytes(24).toString('base64');
  const replacements = [
    ['<meta name="pc-mode" content="local">', '<meta name="pc-mode" content="team">'],
    ["script-src 'unsafe-inline'", `script-src 'nonce-${nonce}'`],
    ['<script>', `<script nonce="${nonce}">`]
  ];
  for (const [before, after] of replacements) {
    if (html.indexOf(before) < 0 || html.indexOf(before) !== html.lastIndexOf(before)) {
      throw new Error('index.html 与服务端的页面配置不匹配。');
    }
    html = html.replace(before, after);
  }
  return html;
}

function state(db, user, forWrite=false) {
  const { version, data } = db.prepare('SELECT version,data FROM workspace WHERE id=1').get();
  const d=v4Init(JSON.parse(data));
  const access=db.prepare('SELECT role,wide FROM memberships WHERE name=?').get(user.name);
  const admin=access?.role==='admin', person=d.staff.find(m=>m.name===user.name);
  if(!admin&&person&&!person.enabled)throw new RequestError(401,'此成员已停用。');
  const effective={name:user.name,role:admin?'admin':person?.role||access?.role||user.role};
  if(!admin&&!access?.wide)effective.scoped=true;
  if(forWrite)return {user:effective,version,data:d};
  if(admin)d.directory=db.prepare('SELECT u.name,coalesce(m.role,u.role) AS role,coalesce(m.wide,0) AS wide,u.disabled FROM users u LEFT JOIN memberships m ON u.name=m.name').all();
  return {user:effective,version,data:visible4(d,effective)};
}

function currentUser(db, digest) {
  return db.prepare(`SELECT users.name, users.role FROM sessions JOIN users USING(name)
    WHERE digest=? AND expires>? AND disabled=0`).get(digest, Date.now());
}

function submit(db, digest, body) {
  return write(db, () => {
    const user = currentUser(db, digest);
    if (!user) throw new RequestError(401, '请先登录或重新登录。');
    if (!Number.isSafeInteger(body.version) || body.version < 0 || !isObject(body.action)) {
      throw new RequestError(400, '请提供数据版本和操作内容。');
    }
    const next = state(db, user,true);
    if (body.version !== next.version) throw new RequestError(409, '数据已更新，请刷新后核对再提交。');
    try {
      if(body.action.type==='member'){
        if(next.user.role!=='admin')throw new Error('请使用管理员账号。');
        const name=body.action.name;
        if(typeof name!=='string'||name!==name.trim()||!db.prepare('SELECT name FROM users WHERE name=? AND disabled=0').get(name)||db.prepare("SELECT name FROM memberships WHERE name=? AND role='admin'").get(name))throw new Error('仅可调整已开通的非管理员账号。');
      }
      apply(next.data, body.action, next.user, new Date().toISOString());
      if(body.action.type==='member')db.prepare('DELETE FROM sessions WHERE name=?').run(body.action.name);
    } catch (error) {
      if (error.constructor !== Error) throw error;
      const status = Number.isInteger(error.status) && error.status >= 400 && error.status < 500 ? error.status : 400;
      throw new RequestError(status, error.message);
    }
    next.version++;
    db.prepare('UPDATE workspace SET version=?,data=? WHERE id=1').run(next.version, JSON.stringify(next.data));
    return state(db,user);
  });
}

function loginHandler(db) {
  const dummySalt = randomBytes(16);
  const dummyVerifier = randomBytes(32);
  let recent = [], busy = 0;
  return async function login({ name, password }, previous) {
    if (typeof name !== 'string' || !validName.test(name) ||
        typeof password !== 'string' || password.length > 1024) {
      throw new RequestError(401, '账号或密码不正确。');
    }
    recent = recent.filter(item => item.at > Date.now() - 60000);
    if (busy >= 2 || recent.length >= 30 || recent.filter(item => item.name === name).length >= 5) {
      throw new RequestError(429, '登录请求过多，请稍后重试。');
    }
    const account = db.prepare('SELECT salt,verifier FROM users WHERE name=? AND disabled=0').get(name);
    busy++;
    let hash;
    try { hash = await passwordHash(password, account?.salt ?? dummySalt); }
    finally { busy--; }
    const match = timingSafeEqual(hash, account?.verifier ?? dummyVerifier);
    return write(db, () => {
      // A CLI password reset or deactivation can finish while scrypt runs.
      const user = match && account && db.prepare(
        'SELECT name,role FROM users WHERE name=? AND disabled=0 AND salt=?'
      ).get(name, account.salt);
      if (!user) {
        recent.push({ at: Date.now(), name });
        record(db, '登录失败', account ? name : '（未知或停用账号）');
        return null;
      }
      recent = recent.filter(item => item.name !== name);
      const token = randomBytes(32).toString('base64url');
      db.prepare('DELETE FROM sessions WHERE expires<=? OR digest=?').run(Date.now(), previous);
      db.prepare('INSERT INTO sessions(digest,name,expires) VALUES (?,?,?)')
        .run(tokenHash(token), name, Date.now() + sessionSeconds * 1000);
      record(db, '登录', name, user.role);
      return { token, snapshot: state(db, user) };
    });
  };
}

export function createTeamServer({ dataDir, origin = process.env.DSP_ORIGIN } = {}) {
  const publicOrigin = origin ? new URL(origin) : null;
  if (publicOrigin && (publicOrigin.protocol !== 'https:' || publicOrigin.href !== publicOrigin.origin + '/')) {
    throw new Error('DSP_ORIGIN 仅支持 HTTPS 站点根地址。');
  }
  const cookieName = publicOrigin ? '__Host-pcdsp' : 'pcdsp';
  const cookie = token => `${cookieName}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${token ? sessionSeconds : 0}`
    + (publicOrigin ? '; Secure' : '');
  const db = database(dataDir);
  const login = loginHandler(db);
  const server = createServer({ requestTimeout: 30000, headersTimeout: 15000 }, async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'same-origin');
    const json = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(body));
    };
    try {
      checkOrigin(req, publicOrigin);
      const path = req.url.split('?')[0];
      if ((req.method === 'GET' || req.method === 'HEAD') && ['/', '/index.html'].includes(path)) {
        const page = await teamPage();
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        return res.end(page);
      }
      const pair = req.headers.cookie?.split(';').map(part => part.trim())
        .find(part => part.startsWith(cookieName + '='));
      const digest = pair ? tokenHash(pair.slice(cookieName.length + 1)) : null;
      if (req.method === 'GET' && path === '/api/state') {
        const user = currentUser(db, digest);
        if (!user) throw new RequestError(401, '请先登录或重新登录。');
        return json(200, state(db, user));
      }
      if (req.method === 'POST' && path === '/api/login') {
        const result = await login(await readJson(req, 8192), digest);
        if (!result) throw new RequestError(401, '账号或密码不正确。');
        res.setHeader('Set-Cookie', cookie(result.token));
        return json(200, result.snapshot);
      }
      if (req.method === 'POST' && path === '/api/logout') {
        await readJson(req, 8192);
        write(db, () => {
          const user = currentUser(db, digest);
          if (user) record(db, '退出', user.name, user.role);
          db.prepare('DELETE FROM sessions WHERE digest=?').run(digest);
        });
        res.setHeader('Set-Cookie', cookie(''));
        return json(200, { ok: true });
      }
      if (req.method === 'POST' && path === '/api/action') {
        if (!digest) throw new RequestError(401, '请先登录或重新登录。');
        return json(200, submit(db, digest, await readJson(req, 4 * 1024 * 1024)));
      }
      throw new RequestError(404, '没有此接口。');
    } catch (error) {
      if (error instanceof RequestError) return json(error.status, { error: error.message });
      console.error(new Date().toISOString(), error.code || error.name);
      json(500, { error: '服务异常，请管理员检查服务配置和数据目录。' });
    }
  });
  server.on('close', () => db.close());
  return server;
}

async function main([command = 'serve', ...args]) {
  if ((command === 'user' && (args.length === 2||args.length===3&&args[2]==='--all')) || (command === 'disable' && args.length === 1)) {
    return manage(command, ...args);
  }
  if (['users', 'events'].includes(command) && !args.length) {
    const db = database();
    try {
      console.table(db.prepare(command === 'users'
        ? 'SELECT u.name,coalesce(m.role,u.role) AS role,coalesce(m.wide,0) AS wide,u.disabled FROM users u LEFT JOIN memberships m ON m.name=u.name ORDER BY u.name'
        : 'SELECT at,event,name,role FROM access_log ORDER BY id DESC LIMIT 100').all());
    } finally { db.close(); }
    return;
  }
  if (command !== 'serve' || args.length) {
    throw new Error('用法  node server.mjs [serve | user 账号 角色 | disable 账号 | users | events]');
  }
  const port = Number(process.env.PORT || 8787);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT 需在 1–65535 之间。');
  const server = createTeamServer();
  server.on('error', error => {
    console.error('启动服务失败，请检查端口和权限。', error.code);
    process.exitCode = 1;
  });
  server.listen(port, '127.0.0.1', () => {
    console.log('品创 DSP 团队版已启动。访问', process.env.DSP_ORIGIN || `http://127.0.0.1:${port}`);
  });
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close());
}

if (import.meta.main) {
  main(process.argv.slice(2)).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
