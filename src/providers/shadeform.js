// Shadeform: 여러 GPU 클라우드를 한 API로 모아 보여 주는 중개 서비스.
// /v1/instances/types의 availability 항목 중 rental_type이 'spot'인 것을 스팟으로 봅니다. API 키 필요(무료 가입).
import { normalizeGpu } from '../gpu.js';
import { makeOffer, missingKey } from '../offer.js';

// 문서상 상위 hourly_price는 센트 단위 정수. availability의 hourly_price는 문자열이며 단위가 명시되지 않아 같은 센트로 봅니다.
const cents = (v) => (v == null || v === '' ? null : Number(v) / 100);

export function shadeformOffersFromTypes(body, fetchedAt) {
  const offers = [];
  for (const t of body.instance_types || []) {
    const cfg = t.configuration || {};
    const count = Number(cfg.num_gpus ?? t.num_gpus) || 1;
    const { model, vram } = normalizeGpu(cfg.gpu_type ?? t.gpu_type);
    const od = cents(t.hourly_price);
    for (const a of t.availability || []) {
      if (a.rental_type !== 'spot' || a.available === false) continue;
      const price = cents(a.hourly_price) ?? null;
      if (!(price > 0)) continue;
      offers.push(makeOffer({
        provider: 'shadeform', instance: `${t.cloud} ${t.shade_instance_type}`, gpu_model: model, gpu_count: count,
        vram_gb: cfg.vram_per_gpu_in_gb ?? vram, region: `${t.cloud} ${a.display_name || a.region}`,
        price_type: 'spot', price_hr: price, ondemand_hr: od && od > price ? od : null,
        note: `Shadeform 경유 (실제 클라우드: ${t.cloud})`, fetched_at: fetchedAt,
      }));
    }
  }
  return offers;
}

export async function collect(env) {
  if (!env.SHADEFORM_API_KEY) return missingKey('SHADEFORM_API_KEY');
  const res = await fetch('https://api.shadeform.ai/v1/instances/types', { headers: { 'x-api-key': env.SHADEFORM_API_KEY } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return { offers: shadeformOffersFromTypes(await res.json(), new Date().toISOString()), errors: [] };
}
