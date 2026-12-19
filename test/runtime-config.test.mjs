// Node 22+: node --experimental-vm-modules --test test/runtime-config.test.mjs
// Covers minimal deployment runtime config, env precedence/locking, capability detection and cache discovery.
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import vm from 'node:vm';

const source = readFileSync(new URL('./worker.js', import.meta.url), 'utf8');
const ZONE = '0123456789abcdef0123456789abcdef';
const ENV_ZONE = 'fedcba9876543210fedcba9876543210';
const ACCOUNT = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

class MemoryD1 {
  constructor() { this.sqlite = new DatabaseSync(':memory:'); }
  async exec(sql) { this.sqlite.exec(sql); return { success: true }; }
  prepare(sql) {
    const db = this.sqlite;
    let args = [];
    return {
      bind(...values) { args = values; return this; },
      async first() { return db.prepare(sql).get(...args) || null; },
      async all() { return { results: db.prepare(sql).all(...args), success: true }; },
      async run() {
        const r = db.prepare(sql).run(...args);
        return { success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
      }
    };
  }
  async batch(statements) {
    this.sqlite.exec('BEGIN');
    try {
      const results = [];
      for (const statement of statements) results.push(await statement.run());
      this.sqlite.exec('COMMIT');
      return results;
    } catch (e) { this.sqlite.exec('ROLLBACK'); throw e; }
  }
}

function cfResponse(url, init) {
  const u = new URL(url);
  const p = u.pathname;
  const method = String((init && init.method) || 'GET').toUpperCase();
  if (p === '/client/v4/user/tokens/verify') return Response.json({ success: true, result: { status: 'active' } });
  if (p === '/client/v4/graphql') {
    return Response.json({ data: { viewer: { zones: [{ httpRequestsAdaptiveGroups: [{ count: 1 }] }] } } });
  }
  if (p === `/client/v4/zones/${ZONE}/dns_records` && method === 'GET') return Response.json({ success: true, result: [] });
  if (p === `/client/v4/accounts/${ACCOUNT}/workers/scripts/proxyhub` && method === 'GET') return Response.json({ success: true, result: {} });
  if (p === '/client/v4/zones' && method === 'GET') return Response.json({ success: true, result: [{ id: ZONE, name: 'example.com' }] });
  if (p === '/client/v4/accounts' && method === 'GET') return Response.json({ success: true, result: [{ id: ACCOUNT, name: 'test-account' }] });
  if (p === `/client/v4/zones/${ZONE}/workers/routes` && method === 'GET') return Response.json({ success: true, result: [{ pattern: 'panel.example.com/*', script: 'proxyhub' }] });
  if (p === `/client/v4/accounts/${ACCOUNT}/workers/scripts` && method === 'GET') return Response.json({ success: true, result: [{ id: 'proxyhub' }] });
  return null;
}

async function fixture(t, options = {}) {
  const DB = new MemoryD1();
  t.after(() => DB.sqlite.close());
  DB.sqlite.exec('CREATE TABLE IF NOT EXISTS app_config (key TEXT PRIMARY KEY, value TEXT)');
  if (options.dbSetup) options.dbSetup(DB.sqlite);
  const calls = [];
  const context = vm.createContext({
    console, URL, URLSearchParams, Request, Response, Headers, Blob, FormData,
    TextEncoder, TextDecoder, Uint8Array, ArrayBuffer, crypto: webcrypto,
    atob, btoa, AbortSignal, ReadableStream, TransformStream, setTimeout, clearTimeout,
    fetch: async (url, init) => {
      const method = String((init && init.method) || 'GET').toUpperCase();
      calls.push({ url: String(url), method, body: init && init.body ? String(init.body) : '' });
      if (options.fetchImpl) {
        const custom = await options.fetchImpl(String(url), init);
        if (custom) return custom;
      }
      if (String(url).includes('raw.githubusercontent.com')) return Response.json({ versions: [] });
      const res = cfResponse(String(url), init);
      if (res) return res;
      throw new Error('unexpected external request: ' + url);
    }
  });
  const module = new vm.SourceTextModule(source + '\nexport { ensureRoutesSchema, resolveRuntimeEnv, getNotifyCfg, clearRuntimeConfigCache };', { context });
  await module.link(specifier => {
    assert.equal(specifier, 'cloudflare:sockets');
    return new vm.SyntheticModule(['connect'], function () {
      this.setExport('connect', () => { throw new Error('Test refuses socket connections'); });
    }, { context });
  });
  await module.evaluate({ timeout: 10000 });
  const api = module.namespace;
  await api.ensureRoutesSchema({ DB });
  const env = { DB, ADMIN_TOKEN: 'runtime-admin', CF_API_TOKEN: 'cf-test-token', ...(options.envExtra || {}) };
  let cookie = '';
  async function request(path, method = 'GET', body, authCookie = cookie, initHeaders = {}, ctx = undefined) {
    const headers = { 'cf-connecting-ip': '192.0.2.10', ...initHeaders };
    if (authCookie) headers.cookie = authCookie;
    if (method !== 'GET') { headers.Origin = 'https://panel.example.com'; headers['Content-Type'] = 'application/json'; }
    return api.default.fetch(new Request('https://panel.example.com' + path, {
      method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) })
    }), env, ctx);
  }
  const login = await request('/api/login', 'POST', { pass: env.ADMIN_TOKEN });
  assert.equal(login.status, 200);
  assert.equal((await login.clone().json()).success, true);
  cookie = login.headers.get('set-cookie').split(';')[0];
  async function json(path, method = 'GET', body, authCookie, initHeaders) {
    const response = await request(path, method, body, authCookie, initHeaders);
    assert.equal(response.status, 200, await response.clone().text());
    return response.json();
  }
  return { api, DB, env, calls, request, json };
}

test('runtime config saves editable CF fields to D1 and marks panel source', async t => {
  const { DB, calls, json, request } = await fixture(t);
  const initial = await json('/api/runtime-config');
  assert.equal(initial.success, true);
  assert.equal(initial.fields.cfZoneId.source, 'default');
  assert.equal(initial.fields.cfZoneId.locked, false);
  assert.equal(initial.envReady.db, true);
  assert.equal(initial.envReady.adminToken, true);
  assert.equal(initial.envReady.cfApiToken, true);

  const saved = await json('/api/runtime-config', 'POST', {
    cfZoneId: ZONE,
    cfDomain: 'https://Panel.Example.com/path?q=1',
    cfAccountId: ACCOUNT,
    cfWorkerName: 'proxyhub'
  });
  assert.equal(saved.success, true);
  assert.equal(saved.fields.cfZoneId.source, 'panel');
  assert.equal(saved.fields.cfDomain.value, 'panel.example.com');
  assert.equal(saved.fields.cfAccountId.value, ACCOUNT);
  assert.equal(saved.fields.cfWorkerName.value, 'proxyhub');
  const row = DB.sqlite.prepare("SELECT value FROM app_config WHERE key = 'runtime_settings_v1'").get();
  assert.ok(row && row.value);
  const stored = JSON.parse(row.value);
  assert.equal(stored.cfZoneId, ZONE);
  assert.equal(stored.cfDomain, 'panel.example.com');
  assert.equal(calls.length, 0, 'saving panel config must not call Cloudflare');

  const invalid = await json('/api/runtime-config', 'POST', { cfZoneId: 'bad' });
  assert.equal(invalid.success, false);
  assert.match(invalid.error, /32 位十六进制/);

  const panelPage = await request('/', 'GET', undefined, undefined, {}, { waitUntil() {} });
  assert.equal(panelPage.status, 200);
  const html = await panelPage.text();
  assert.ok(html.includes('id="setSec-runtime"'));
  assert.ok(html.includes('function runCapabilityCheck'));
  assert.ok(html.includes('function saveRuntimeConfig'));
});

test('env CF variables override panel values, lock inputs and survive for-in binding backup', async t => {
  const { api, DB, env, json } = await fixture(t, { envExtra: { CF_ZONE_ID: ENV_ZONE } });
  DB.sqlite.prepare('INSERT OR REPLACE INTO app_config (key, value) VALUES (?, ?)').run('runtime_settings_v1', JSON.stringify({ cfZoneId: ZONE, cfWorkerName: 'proxyhub' }));
  api.clearRuntimeConfigCache();
  const cfg = await json('/api/runtime-config');
  assert.equal(cfg.fields.cfZoneId.value, ENV_ZONE);
  assert.equal(cfg.fields.cfZoneId.source, 'env');
  assert.equal(cfg.fields.cfZoneId.locked, true);
  assert.equal(cfg.fields.cfWorkerName.source, 'panel');
  assert.equal(cfg.fields.cfWorkerName.locked, false);

  const rejected = await json('/api/runtime-config', 'POST', { cfZoneId: ZONE });
  assert.equal(rejected.success, false);
  assert.match(rejected.error, /CF_ZONE_ID 已由 Worker 环境变量设置/);
  const allowed = await json('/api/runtime-config', 'POST', { cfWorkerName: 'newname' });
  assert.equal(allowed.success, true);
  const stored = JSON.parse(DB.sqlite.prepare("SELECT value FROM app_config WHERE key = 'runtime_settings_v1'").get().value);
  assert.equal(stored.cfZoneId, ZONE, 'old panel value is retained while env wins');
  assert.equal(stored.cfWorkerName, 'newname');

  const resolved = await api.resolveRuntimeEnv(env);
  assert.equal(resolved.CF_ZONE_ID, ENV_ZONE);
  assert.equal(resolved.CF_WORKER_NAME, 'newname');
  const forInKeys = [];
  for (const k in resolved) forInKeys.push(k);
  assert.ok(forInKeys.includes('ADMIN_TOKEN'), 'real env vars remain enumerable');
  assert.ok(!forInKeys.includes('CF_WORKER_NAME'), 'panel-only value must not leak into env binding backup');
});

test('capability detection is read-only, reports per-feature status and keeps notify panel editable', async t => {
  const { DB, calls, json } = await fixture(t);
  await json('/api/runtime-config', 'POST', { cfZoneId: ZONE, cfDomain: 'panel.example.com', cfAccountId: ACCOUNT, cfWorkerName: 'proxyhub' });
  await json('/api/account', 'POST', { notify: { barkKey: 'bark-secret', barkNotify: true, tgToken: 'tg-secret', tgChatId: '12345', tgNotify: true } });
  const before = DB.sqlite.prepare("SELECT key, value FROM app_config ORDER BY key").all();
  const notifyBefore = await json('/api/account/notify');
  assert.equal(notifyBefore.barkKey, '********');
  assert.equal(calls.length, 0);

  const det = await json('/api/runtime-config/detect', 'POST', {});
  assert.equal(det.success, true);
  const byId = Object.fromEntries(det.features.map(f => [f.id, f]));
  for (const id of ['reverse_proxy', 'admin_auth', 'cf_token', 'cf_analytics', 'cf_domain_traffic', 'cf_dns', 'cf_placement', 'notify_bark', 'notify_tg']) {
    assert.equal(byId[id].status, 'ok', id + ': ' + JSON.stringify(byId[id]));
  }
  assert.equal(byId.cf_cache_purge.status, 'pending');
  assert.equal(byId.notify_serverchan.status, 'unconfigured');
  assert.equal(byId.tg_group_daily.status, 'unconfigured');
  assert.equal(byId.tg_daily_stats.status, 'ok');
  assert.equal(byId.cf_dns.statusLabel, '可用');
  // Read-only CF methods only: GET plus the GraphQL read query.
  assert.ok(calls.every(c => {
    const p = new URL(c.url).pathname;
    return (c.method === 'GET' && (p === '/client/v4/user/tokens/verify' || p.includes('/dns_records') || p.includes('/workers/scripts/'))) ||
      (c.method === 'POST' && p === '/client/v4/graphql');
  }), JSON.stringify(calls));
  assert.ok(!calls.some(c => /purge_cache|dns_records/.test(c.url) && c.method !== 'GET'));
  const after = DB.sqlite.prepare("SELECT key, value FROM app_config ORDER BY key").all();
  assert.deepEqual(after, before, 'detection must not modify D1');
  const notifyAfter = await json('/api/account/notify');
  assert.equal(notifyAfter.barkKey, '********');
  assert.equal(notifyAfter.tgToken, '********');
});

test('permission and invalid token states are distinguished without writing', async t => {
  const { json } = await fixture(t, {
    fetchImpl: async (url, init) => {
      const p = new URL(url).pathname;
      if (p === '/client/v4/graphql') return Response.json({ errors: [{ code: 10000, message: 'Authentication error' }] });
      if (p.includes('/dns_records')) return new Response('forbidden', { status: 403 });
      if (p.includes('/workers/scripts/')) return new Response('forbidden', { status: 403 });
      return null;
    }
  });
  await json('/api/runtime-config', 'POST', { cfZoneId: ZONE, cfDomain: 'panel.example.com', cfAccountId: ACCOUNT, cfWorkerName: 'proxyhub' });
  const det = await json('/api/runtime-config/detect', 'POST', {});
  const byId = Object.fromEntries(det.features.map(f => [f.id, f]));
  assert.equal(byId.cf_token.status, 'ok');
  assert.equal(byId.cf_analytics.status, 'permission');
  assert.equal(byId.cf_domain_traffic.status, 'permission');
  assert.equal(byId.cf_dns.status, 'permission');
  assert.equal(byId.cf_placement.status, 'permission');
  assert.equal(byId.cf_cache_purge.status, 'permission');
});

test('missing CF_API_TOKEN reports missing variables and never calls Cloudflare', async t => {
  const { calls, json } = await fixture(t, { envExtra: { CF_API_TOKEN: '' } });
  const det = await json('/api/runtime-config/detect', 'POST', {});
  const byId = Object.fromEntries(det.features.map(f => [f.id, f]));
  assert.equal(byId.cf_token.status, 'missing_var');
  assert.equal(byId.cf_analytics.status, 'missing_var');
  assert.equal(byId.cf_dns.status, 'missing_var');
  assert.equal(calls.length, 0);
});

test('discover fills candidates read-only and does not save D1', async t => {
  const { DB, json } = await fixture(t);
  const res = await json('/api/runtime-config/discover', 'POST', {});
  assert.equal(res.success, true);
  assert.equal(res.discovered.cfZoneId, ZONE);
  assert.equal(res.discovered.cfDomain, 'panel.example.com');
  assert.equal(res.discovered.cfAccountId, ACCOUNT);
  assert.equal(res.discovered.cfWorkerName, 'proxyhub');
  const row = DB.sqlite.prepare("SELECT value FROM app_config WHERE key = 'runtime_settings_v1'").get();
  assert.equal(row, undefined, 'discovery is read-only');
});

test('getNotifyCfg keeps panel values over env fallback and existing D1 notification API stays compatible', async t => {
  const { api, env, json } = await fixture(t, { envExtra: { TG_BOT_TOKEN: 'env-tg-token', TG_CHAT_ID: '999' } });
  const fallback = await api.getNotifyCfg(env);
  assert.equal(fallback.tgToken, 'env-tg-token');
  assert.equal(fallback.tgChatId, '999');

  const saved = await json('/api/account', 'POST', {
    notify: { barkKey: 'bark-panel', barkNotify: true, tgToken: 'panel-token', tgChatId: '12345', tgNotify: true }
  });
  assert.equal(saved.success, true);
  const panel = await api.getNotifyCfg(env);
  assert.equal(panel.barkKey, 'bark-panel');
  assert.equal(panel.tgToken, 'panel-token', 'panel config overrides env fallback');
  assert.equal(panel.tgChatId, '12345');

  const got = await json('/api/account/notify');
  assert.equal(got.success, true);
  assert.equal(got.barkKey, '********');
  assert.equal(got.tgToken, '********');
  assert.equal(got.tgChatId, '12345');
});
