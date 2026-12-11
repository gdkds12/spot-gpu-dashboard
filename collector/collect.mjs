#!/usr/bin/env node
// 서버 cron에서 매시간 실행하는 수집기 (Node 20.6 이상).
// 각 클라우드 가격을 받아 정규화한 뒤, Worker의 /api/ingest로 보냅니다.
// 실행: node --env-file=collector/.env collector/collect.mjs
// collector/.env가 있으면 스스로도 읽으므로 --env-file 없이 실행해도 됩니다 (이미 있는 환경 변수는 덮어쓰지 않음).
import { existsSync, readFileSync } from 'node:fs';
import { AZURE_FAMILIES } from '../src/providers/azure.js';
import { summarize } from '../src/store.js';

// 켠 공급자만 불러옵니다 (AWS를 끄면 aws4fetch도 필요 없음).
const MODULES = {
  aws: () => import('../src/providers/aws.js'),
  azure: () => import('../src/providers/azure.js'),
  gcp: () => import('../src/providers/gcp.js'),
  oracle: () => import('../src/providers/oracle.js'),
  vast: () => import('../src/providers/vast.js'),
  verda: () => import('../src/providers/verda.js'),
  runpod: () => import('../src/providers/runpod.js'),
  shadeform: () => import('../src/providers/shadeform.js'),
  hyperstack: () => import('../src/providers/hyperstack.js'),
  salad: () => import('../src/providers/salad.js'),
  novita: () => import('../src/providers/novita.js'),
  beam: () => import('../src/providers/beam.js'),
  alibaba: () => import('../src/providers/alibaba.js'),
  tencent: () => import('../src/providers/tencent.js'),
};
// 대형 클라우드(AWS·GCP·알리바바·텐센트)는 기본으로 끕니다. 켜려면 PROVIDERS에 이름을 넣으세요.
export const DEFAULT_PROVIDERS = 'azure,oracle,vast,verda,runpod,shadeform,hyperstack,salad,novita,beam';

/** "azure,vast" → ['azure:NC','azure:ND','azure:NV','vast'] */
export function jobsFromConfig(value = DEFAULT_PROVIDERS) {
  const jobs = [];
  for (const raw of String(value || DEFAULT_PROVIDERS).split(',')) {
    const name = raw.trim().toLowerCase();
    if (!name) continue;
    if (name === 'azure') jobs.push(...AZURE_FAMILIES.map((f) => `azure:${f}`));
    else if (name.startsWith('azure:')) jobs.push(`azure:${name.slice(6).toUpperCase()}`);
    else if (MODULES[name]) jobs.push(name);
    else throw new Error(`알 수 없는 공급자: ${name} (가능: ${Object.keys(MODULES).join(', ')})`);
  }
  return [...new Set(jobs)];
}

/**
 * KEY=VALUE 형식의 .env 파일을 읽어 env에 없는 키만 채웁니다. 파일이 없으면 아무것도 하지 않습니다.
 * 반환값: 새로 채운 키 개수 (파일이 없으면 0)
 */
export function loadEnvFile(path, env = process.env) {
  if (!existsSync(path)) return 0;
  let n = 0;
  for (const raw of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const m = raw.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!m) continue;
    let value = m[2].trim();
    const q = value[0];
    if ((q === '"' || q === "'") && value.lastIndexOf(q) > 0) value = value.slice(1, value.lastIndexOf(q));
    else value = value.replace(/\s+#.*$/, '');
    if (env[m[1]] !== undefined) continue;
    env[m[1]] = value;
    n++;
  }
  return n;
}

/** 수집 결과 → ingest 본문(첫 줄 메타 JSON, 둘째 줄 offer 배열) */
export function buildBody(job, result, pruneDays) {
  let meta;
  let offers = [];
  if (result instanceof Error) {
    meta = { job, status: 'error', message: String(result.message || result).slice(0, 500) };
  } else if (result.skipped) {
    meta = { job, status: 'skipped', message: result.message, offer_count: 0, summary: [] };
  } else if (!result.offers?.length && result.errors?.length) {
    // 전부 실패하면 오류로 보내 이전 가격을 그대로 둡니다.
    meta = { job, status: 'error', message: result.errors.join(' / ').slice(0, 500) };
  } else {
    offers = result.offers;
    const message = result.errors?.length ? `일부 실패: ${result.errors.join(' / ')}`.slice(0, 500) : null;
    meta = { job, status: 'ok', message, offer_count: offers.length, summary: summarize(offers) };
  }
  if (pruneDays) meta.prune_days = pruneDays;
  return `${JSON.stringify(meta)}\n${JSON.stringify(offers)}`;
}

async function runJob(job, env) {
  const name = job.split(':')[0];
  try {
    return await (await MODULES[name]()).collect(env, job);
  } catch (e) {
    return e instanceof Error ? e : new Error(String(e));
  }
}

async function send(env, body) {
  const res = await fetch(new URL('/api/ingest', env.INGEST_URL), {
    method: 'POST',
    headers: { authorization: `Bearer ${env.INGEST_TOKEN}`, 'content-type': 'text/plain; charset=utf-8' },
    body,
  });
  if (!res.ok) throw new Error(`ingest HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
}

export async function main(env = process.env) {
  const dry = env.DRY_RUN === '1';
  if (!dry && (!env.INGEST_URL || !env.INGEST_TOKEN)) {
    throw new Error('INGEST_URL과 INGEST_TOKEN을 .env에 넣어 주세요 (확인만 하려면 DRY_RUN=1)');
  }
  const jobs = jobsFromConfig(env.PROVIDERS);
  const pruneDays = Number(env.HISTORY_DAYS || 90);
  let failed = 0;
  for (const [i, job] of jobs.entries()) {
    const t = Date.now();
    const result = await runJob(job, env);
    const body = buildBody(job, result, i === jobs.length - 1 ? pruneDays : 0);
    const meta = JSON.parse(body.slice(0, body.indexOf('\n')));
    const line = `${new Date().toISOString()} ${job.padEnd(10)} ${meta.status.padEnd(7)} ${String(meta.offer_count ?? '-').padStart(5)}개 ${Date.now() - t}ms${meta.message ? ` ${meta.message}` : ''}`;
    if (meta.status === 'error') failed++;
    if (dry) { console.log(`[dry] ${line}`); continue; }
    try {
      await send(env, body);
      console.log(line);
    } catch (e) {
      failed++;
      console.error(`${line} → 전송 실패: ${e.message}`);
    }
  }
  return failed;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  loadEnvFile(new URL('./.env', import.meta.url));
  main().then((failed) => { process.exitCode = failed ? 1 : 0; }, (e) => { console.error(e.message); process.exitCode = 2; });
}
