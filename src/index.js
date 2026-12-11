// Cloudflare Worker: 저장(D1)과 대시보드만 맡습니다. 수집은 서버의 cron(collector/collect.mjs)이 합니다.
// 무료 플랜의 호출당 CPU 10ms 안에 들도록, 받은 가격 목록은 다시 파싱하지 않고 문자열 그대로 저장·응답합니다.
import { saveIngest, pruneHistory } from './store.js';

const json = (data, init = {}) => new Response(JSON.stringify(data), {
  ...init, headers: { 'content-type': 'application/json; charset=utf-8', ...(init.headers || {}) },
});

/** 길이가 같은 두 문자열을 시간 차 없이 비교 */
function sameSecret(a, b) {
  const x = new TextEncoder().encode(a || '');
  const y = new TextEncoder().encode(b || '');
  if (!x.length || x.length !== y.length) return false;
  let d = 0;
  for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i];
  return d === 0;
}

const JOB_RE = /^[a-z]+(:[A-Z]+)?$/;
const MAX_BODY = 8 * 1024 * 1024;

/**
 * POST /api/ingest  (Authorization: Bearer INGEST_TOKEN)
 * 본문: 첫 줄은 작은 JSON 메타, 둘째 줄부터는 offer 배열 JSON
 *   {"job":"azure:NC","status":"ok|error|skipped","message":null,"summary":[...],"prune_days":90}
 *   [{"provider":"azure",...}, ...]
 */
async function ingest(request, env) {
  if (!sameSecret(request.headers.get('authorization')?.replace(/^Bearer /, ''), env.INGEST_TOKEN)) {
    return json({ error: 'forbidden' }, { status: 403 });
  }
  if (Number(request.headers.get('content-length') || 0) > MAX_BODY) return json({ error: 'too large' }, { status: 413 });
  const body = await request.text();
  const nl = body.indexOf('\n');
  const meta = JSON.parse(nl < 0 ? body : body.slice(0, nl));
  const offers = nl < 0 ? '[]' : body.slice(nl + 1).trim() || '[]';
  if (!JOB_RE.test(meta.job || '')) return json({ error: 'bad job' }, { status: 400 });
  if (!['ok', 'error', 'skipped'].includes(meta.status)) return json({ error: 'bad status' }, { status: 400 });
  if (offers[0] !== '[' || offers[offers.length - 1] !== ']') return json({ error: 'offers must be a JSON array' }, { status: 400 });
  await saveIngest(env.DB, meta, offers);
  if (meta.prune_days) await pruneHistory(env.DB, Number(meta.prune_days));
  return json({ ok: true, job: meta.job });
}

async function apiOffers(env) {
  const { results } = await env.DB.prepare('SELECT job, provider, fetched_at, checked_at, status, message, offer_count, data FROM snapshots ORDER BY job').all();
  // 저장된 JSON 배열을 이어 붙이기만 합니다(파싱하지 않음).
  const parts = results.filter((r) => r.data && r.data !== '[]').map((r) => r.data.slice(1, -1));
  const jobs = results.map(({ data, ...rest }) => rest);
  const body = `{"generated_at":${JSON.stringify(new Date().toISOString())},"jobs":${JSON.stringify(jobs)},"offers":[${parts.join(',')}]}`;
  return new Response(body, { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=300' } });
}

async function apiHistory(env, url) {
  const gpu = url.searchParams.get('gpu');
  if (!gpu) return json({ error: 'gpu 파라미터가 필요합니다' }, { status: 400 });
  const days = Math.min(Math.max(Number(url.searchParams.get('days')) || 14, 1), 365);
  const type = url.searchParams.get('type') === 'ondemand' ? 'ondemand' : 'spot';
  const since = new Date(Date.now() - days * 86400_000).toISOString().slice(0, 13) + ':00Z';
  const { results } = await env.DB.prepare(
    `SELECT hour, provider, MIN(min_gpu_hr) AS min_gpu_hr, SUM(offers) AS offers
       FROM price_history WHERE gpu_model = ?1 AND price_type = ?2 AND hour >= ?3
      GROUP BY hour, provider ORDER BY hour`,
  ).bind(gpu, type, since).all();
  return json({ gpu, type, days, points: results }, { headers: { 'cache-control': 'public, max-age=300' } });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (url.pathname === '/api/ingest' && request.method === 'POST') return await ingest(request, env);
      if (url.pathname === '/api/offers') return await apiOffers(env);
      if (url.pathname === '/api/history') return await apiHistory(env, url);
    } catch (e) {
      return json({ error: e.message }, { status: 500 });
    }
    if (url.pathname.startsWith('/api/')) return json({ error: 'not found' }, { status: 404 });
    return env.ASSETS.fetch(request);
  },
};
