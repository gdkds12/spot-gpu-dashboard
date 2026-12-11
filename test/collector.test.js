import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jobsFromConfig, buildBody, DEFAULT_PROVIDERS, main, loadEnvFile } from '../collector/collect.mjs';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import worker from '../src/index.js';

test('공급자 설정: 기본은 AWS·GCP 꺼짐, azure는 계열별로 펼침', () => {
  const jobs = jobsFromConfig(undefined);
  assert.deepEqual(jobs, ['azure:NC', 'azure:ND', 'azure:NV', 'oracle', 'vast', 'verda', 'runpod', 'shadeform', 'hyperstack', 'salad', 'novita', 'beam']);
  for (const big of ['aws', 'gcp', 'alibaba', 'tencent']) assert.ok(!jobs.includes(big));
  assert.ok(!DEFAULT_PROVIDERS.includes('aws') && !DEFAULT_PROVIDERS.includes('gcp'));
  assert.ok(jobs.includes('beam')); // 키 없이 동작하므로 기본 켜짐
  assert.deepEqual(jobsFromConfig('aws, azure:nd ,vast'), ['aws', 'azure:ND', 'vast']);
  assert.throws(() => jobsFromConfig('azure,ibm'), /알 수 없는 공급자/);
});

test('ingest 본문: 성공은 요약 포함, 실패는 가격 없이 상태만', () => {
  const offers = [
    { provider: 'vast', gpu_model: 'H100', gpu_count: 1, price_type: 'spot', price_per_gpu_hr: 1.2 },
    { provider: 'vast', gpu_model: 'H100', gpu_count: 2, price_type: 'spot', price_per_gpu_hr: 1.0 },
  ];
  const ok = buildBody('vast', { offers, errors: [] }, 90);
  const [m, o] = ok.split('\n');
  const meta = JSON.parse(m);
  assert.equal(meta.status, 'ok');
  assert.equal(meta.prune_days, 90);
  assert.equal(meta.summary[0].min, 1.0);
  assert.equal(JSON.parse(o).length, 2);
  const err = buildBody('azure:NC', new Error('timeout'), 0).split('\n');
  assert.equal(JSON.parse(err[0]).status, 'error');
  assert.equal(err[1], '[]');
  assert.equal(JSON.parse(buildBody('aws', { offers: [], errors: ['us-east-1: HTTP 401'] }).split('\n')[0]).status, 'error');
  assert.equal(JSON.parse(buildBody('aws', { skipped: true, offers: [], message: '키 없음' }).split('\n')[0]).status, 'skipped');
});

// D1 대신 쓰는 아주 작은 가짜 DB (실행된 SQL만 기록)
function fakeDb() {
  const calls = [];
  const stmt = (sql) => ({ sql, args: [], bind(...a) { this.args = a; return this; }, async run() { calls.push([this]); return {}; }, async all() { return { results: [] }; } });
  return { calls, prepare: stmt, async batch(list) { calls.push(list); return []; } };
}

test('Worker /api/ingest: 토큰 없으면 거부, 맞으면 한 번의 batch로 저장', async () => {
  const env = { INGEST_TOKEN: 'secret-token-123', DB: fakeDb() };
  const body = buildBody('vast', { offers: [{ gpu_model: 'A100 80GB', gpu_count: 1, price_type: 'spot', price_per_gpu_hr: 0.9 }], errors: [] }, 0);
  const req = (auth) => new Request('https://x/api/ingest', { method: 'POST', headers: auth ? { authorization: auth } : {}, body });
  assert.equal((await worker.fetch(req(null), env)).status, 403);
  assert.equal((await worker.fetch(req('Bearer wrong-token-123'), env)).status, 403);
  const res = await worker.fetch(req('Bearer secret-token-123'), env);
  assert.equal(res.status, 200);
  assert.equal(env.DB.calls.length, 1);
  const [snap, hist] = env.DB.calls[0];
  assert.match(snap.sql, /INSERT INTO snapshots/);
  assert.equal(snap.args[7], body.slice(body.indexOf('\n') + 1)); // 가격 목록은 받은 문자열 그대로
  assert.match(hist.sql, /price_history/);
  const bad = new Request('https://x/api/ingest', { method: 'POST', headers: { authorization: 'Bearer secret-token-123' }, body: '{"job":"x; drop","status":"ok"}\n[]' });
  assert.equal((await worker.fetch(bad, env)).status, 400);
});

test('수집기 dry-run: 키 없는 공급자는 건너뜀, 네트워크 실패는 오류로 기록 후 계속', async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('network down'); };
  const logs = [];
  const realLog = console.log;
  console.log = (l) => logs.push(l);
  try {
    const failed = await main({ DRY_RUN: '1', PROVIDERS: 'aws,runpod,vast' }); // 키를 넘기지 않으므로 aws·runpod는 건너뜀
    assert.equal(failed, 1);
  } finally {
    globalThis.fetch = realFetch;
    console.log = realLog;
  }
  assert.match(logs[0], /aws\s+skipped/);
  assert.match(logs[1], /runpod\s+skipped/);
  assert.match(logs[2], /vast\s+error/);
});

test('.env 읽기: 빈 값·따옴표·주석 처리, 이미 있는 값은 그대로, 파일이 없어도 동작', () => {
  const dir = mkdtempSync(join(tmpdir(), 'envtest-'));
  const file = join(dir, '.env');
  writeFileSync(file, '# 주석\nRUNPOD_API_KEY=abc123\nVAST_API_KEY=\nSALAD_ORGANIZATION="my org"\nPROVIDERS=vast # 메모\nINGEST_TOKEN=from-file\n');
  const env = { INGEST_TOKEN: 'already-set' };
  assert.equal(loadEnvFile(file, env), 4);
  assert.equal(env.RUNPOD_API_KEY, 'abc123');
  assert.equal(env.VAST_API_KEY, '');
  assert.equal(env.SALAD_ORGANIZATION, 'my org');
  assert.equal(env.PROVIDERS, 'vast');
  assert.equal(env.INGEST_TOKEN, 'already-set');
  assert.equal(loadEnvFile(join(dir, 'none.env'), env), 0);
});
