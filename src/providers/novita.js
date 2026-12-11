// Novita AI: GPU 인스턴스 상품 목록(v2)에 스팟 가격(pricing.spot)이 있습니다. API 키 필요.
// 문서에 통화 단위가 적혀 있지 않아 pricing.precision(소수 자릿수)으로 나눠 USD로 보고, 값이 상식 범위를 벗어나면 버립니다.
import { normalizeGpu } from '../gpu.js';
import { makeOffer, missingKey } from '../offer.js';

const scale = (v, precision) => (v == null ? null : Number(v) / 10 ** (Number.isFinite(precision) ? precision : 5));

export function novitaOffersFromProducts(body, fetchedAt) {
  const offers = [];
  let odd = 0;
  for (const p of body.data || []) {
    const gpu = p.resource_spec?.gpu || {};
    const spot = p.pricing?.spot;
    if (!spot) continue;
    const prec = p.pricing?.precision;
    const price = scale(spot.final_price ?? spot.base_price, prec);
    if (!(price > 0.01 && price < 50)) { odd++; continue; }
    const { model, vram } = normalizeGpu(gpu.name ? `${gpu.name}${gpu.memory_gb ? ` ${gpu.memory_gb}GB` : ""}` : p.name);
    const od = scale(p.pricing?.on_demand?.final_price ?? p.pricing?.postpaid?.final_price, prec) || null;
    offers.push(makeOffer({
      provider: 'novita', instance: p.name, gpu_model: model, gpu_count: 1, vram_gb: gpu.memory_gb ?? vram,
      region: (p.regions || p.region_ids || []).join(', ') || 'Novita', price_type: 'spot', price_hr: price,
      ondemand_hr: od && od > price ? od : null, note: 'GPU 1개 기준', fetched_at: fetchedAt,
    }));
  }
  return { offers, odd };
}

export async function collect(env) {
  if (!env.NOVITA_API_KEY) return missingKey('NOVITA_API_KEY');
  const fetchedAt = new Date().toISOString();
  const offers = [];
  const errors = [];
  let cursor = '';
  for (let page = 0; page < 10; page++) {
    const url = `https://api.novita.ai/gpus/v2/products?type=gpu&category=instance&limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`;
    const res = await fetch(url, { headers: { authorization: `Bearer ${env.NOVITA_API_KEY}` } });
    if (!res.ok) { errors.push(`HTTP ${res.status}`); break; }
    const body = await res.json();
    const r = novitaOffersFromProducts(body, fetchedAt);
    offers.push(...r.offers);
    if (r.odd) errors.push(`가격 단위가 예상과 달라 ${r.odd}개 제외`);
    cursor = body.next_cursor || body.pagination?.next_cursor || body.cursor || '';
    if (!cursor) break;
  }
  return { offers, errors };
}
