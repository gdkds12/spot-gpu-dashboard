// Hyperstack (NexGen Cloud): 가격표 API에 스팟 GPU가 이름 끝 '-spot'으로 따로 나옵니다. API 키 필요.
import { normalizeGpu } from '../gpu.js';
import { makeOffer, missingKey } from '../offer.js';

export function hyperstackOffersFromPricebook(list, fetchedAt) {
  const byName = new Map((list || []).map((r) => [String(r.name), r]));
  const offers = [];
  for (const r of list || []) {
    const name = String(r.name || '');
    if (!/-spot$/i.test(name)) continue;
    const base = name.replace(/-spot$/i, '');
    const { model, vram } = normalizeGpu(base);
    const price = Number(r.value ?? r.original_value);
    if (!(price > 0) || model === base) continue; // GPU가 아닌 항목은 건너뜀
    const od = Number(byName.get(base)?.original_value ?? byName.get(base)?.value) || null;
    offers.push(makeOffer({
      provider: 'hyperstack', instance: name, gpu_model: model, gpu_count: 1, vram_gb: vram, region: 'Hyperstack',
      price_type: 'spot', price_hr: price, ondemand_hr: od, note: 'GPU 1개당 요금 (가격표 기준, 재고는 별도)', fetched_at: fetchedAt,
    }));
  }
  return offers;
}

export async function collect(env) {
  if (!env.HYPERSTACK_API_KEY) return missingKey('HYPERSTACK_API_KEY');
  const res = await fetch('https://infrahub-api.nexgencloud.com/v1/pricebook', { headers: { api_key: env.HYPERSTACK_API_KEY, accept: 'application/json' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return { offers: hyperstackOffersFromPricebook(await res.json(), new Date().toISOString()), errors: [] };
}
