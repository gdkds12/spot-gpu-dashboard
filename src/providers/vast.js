// Vast.ai 인터럽터블(입찰) 인스턴스. 개인·데이터센터 호스트가 섞인 마켓플레이스라 같은 GPU도 가격 편차가 큽니다.
// 문서상 API 키가 필요하다고 되어 있어 키가 있으면 붙이고, 없으면 키 없이 시도합니다.
import { normalizeGpu } from '../gpu.js';
import { makeOffer } from '../offer.js';

export function vastQuery(limit = 3000) {
  return { rentable: { eq: true }, rented: { eq: false }, type: 'bid', order: [['dph_total', 'asc']], limit };
}

/** offers 배열 → GPU·수량·국가별 최저가 offer */
export function vastOffersFromBundles(list, fetchedAt) {
  const best = new Map();
  for (const o of list || []) {
    const n = Number(o.num_gpus) || 1;
    const price = Number(o.min_bid) > 0 ? Number(o.min_bid) : Number(o.dph_total);
    if (!(price > 0)) continue;
    const { model, vram } = normalizeGpu(o.gpu_name);
    const country = String(o.geolocation || '').split(',').pop().trim() || '?';
    const key = `${model}|${n}|${country}`;
    const prev = best.get(key);
    if (!prev || price < prev.price) best.set(key, { o, n, price, model, vram, country, count: (prev?.count || 0) + 1 });
    else prev.count++;
  }
  return [...best.values()].map(({ o, n, price, model, vram, country, count }) => makeOffer({
    provider: 'vast', instance: `${n}x ${String(o.gpu_name).replace(/_/g, ' ')}`,
    gpu_model: model, gpu_count: n,
    vram_gb: o.gpu_ram ? Math.round(Number(o.gpu_ram) / 1024) : vram,
    region: country, price_type: 'spot', price_hr: price,
    ondemand_hr: Number(o.dph_total) > price ? Number(o.dph_total) : null,
    note: `같은 조건 ${count}건 중 최저 입찰가 · 스토리지 요금 별도`, fetched_at: fetchedAt,
  }));
}

export async function collect(env) {
  const fetchedAt = new Date().toISOString();
  const headers = { accept: 'application/json' };
  if (env.VAST_API_KEY) headers.authorization = `Bearer ${env.VAST_API_KEY}`;
  const q = encodeURIComponent(JSON.stringify(vastQuery()));
  const res = await fetch(`https://console.vast.ai/api/v0/bundles/?q=${q}`, { headers });
  if (!res.ok) throw new Error(`HTTP ${res.status}${env.VAST_API_KEY ? '' : ' (VAST_API_KEY 설정 필요할 수 있음)'}`);
  const body = await res.json();
  return { offers: vastOffersFromBundles(body.offers, fetchedAt), errors: [] };
}
