// Runpod. 스팟(입찰) Pod는 Runpod GraphQL 스키마에 "Spot pods are no longer offered"로 표시돼 더 이상 없습니다.
// 대신 저렴한 커뮤니티 클라우드 가격을 '온디맨드 비교용'으로 수집합니다. v2 카탈로그 API는 API 키가 필요합니다.
import { normalizeGpu } from '../gpu.js';
import { makeOffer, missingKey } from '../offer.js';

export function runpodOffersFromCatalog(body, fetchedAt) {
  const offers = [];
  for (const g of body.gpus || []) {
    const { model, vram } = normalizeGpu(g.id || g.name);
    for (const cloud of ['community', 'secure']) {
      const price = g.price?.[cloud];
      if (!g[cloud] || !(price > 0)) continue;
      offers.push(makeOffer({
        provider: 'runpod', instance: `${g.name} (${cloud === 'community' ? '커뮤니티' : '시큐어'})`,
        gpu_model: model, gpu_count: 1, vram_gb: g.memory || vram, region: cloud === 'community' ? '커뮤니티 클라우드' : '시큐어 클라우드',
        price_type: 'ondemand', price_hr: price,
        note: 'Runpod는 스팟을 종료해 온디맨드 가격만 비교용으로 표시', fetched_at: fetchedAt,
      }));
    }
  }
  return offers;
}

export async function collect(env) {
  if (!env.RUNPOD_API_KEY) return missingKey('RUNPOD_API_KEY');
  const res = await fetch('https://api.runpod.io/v2/catalog/gpus', { headers: { authorization: `Bearer ${env.RUNPOD_API_KEY}` } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return { offers: runpodOffersFromCatalog(await res.json(), new Date().toISOString()), errors: [] };
}
