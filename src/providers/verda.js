// Verda(옛 DataCrunch). /v1/instance-types 응답에 위치별 온디맨드·스팟 가격이 함께 있습니다.
// 인증은 OAuth client credentials 방식. 키가 없으면 인증 없이 한 번 시도합니다.
import { normalizeGpu } from '../gpu.js';
import { makeOffer } from '../offer.js';

const BASE = 'https://api.verda.com/v1';

export function verdaOffersFromTypes(types, fetchedAt) {
  const offers = [];
  for (const t of types || []) {
    const n = Number(t.gpu?.number_of_gpus) || 0;
    if (!n) continue; // CPU 전용 인스턴스 제외
    const { model, vram } = normalizeGpu(t.model || t.gpu?.description || t.instance_type);
    const totalMem = Number(t.gpu_memory?.size_in_gigabytes) || null;
    const perGpu = vram || (totalMem ? Math.round(totalMem / n) : null);
    const locs = Array.isArray(t.location_prices) && t.location_prices.length
      ? t.location_prices
      : [{ location_code: '기본', price_per_hour: t.price_per_hour, spot_price: t.spot_price }];
    for (const l of locs) {
      const spot = Number(l.spot_price);
      if (!(spot > 0)) continue;
      offers.push(makeOffer({
        provider: 'verda', instance: t.instance_type, gpu_model: model, gpu_count: n, vram_gb: perGpu,
        region: l.location_code, price_type: 'spot', price_hr: spot,
        ondemand_hr: Number(l.price_per_hour) || null,
        note: '가격이 있어도 해당 위치에 재고가 있다는 뜻은 아님', fetched_at: fetchedAt,
      }));
    }
  }
  return offers;
}

async function token(env) {
  if (!env.VERDA_CLIENT_ID || !env.VERDA_CLIENT_SECRET) return null;
  const res = await fetch(`${BASE}/oauth2/token`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ grant_type: 'client_credentials', client_id: env.VERDA_CLIENT_ID, client_secret: env.VERDA_CLIENT_SECRET }),
  });
  if (!res.ok) throw new Error(`토큰 발급 실패 HTTP ${res.status}`);
  return (await res.json()).access_token;
}

export async function collect(env) {
  const t = await token(env);
  const res = await fetch(`${BASE}/instance-types?currency=usd`, { headers: t ? { authorization: `Bearer ${t}` } : {} });
  if (!res.ok) throw new Error(`HTTP ${res.status}${t ? '' : ' (VERDA_CLIENT_ID/SECRET 설정 필요할 수 있음)'}`);
  return { offers: verdaOffersFromTypes(await res.json(), new Date().toISOString()), errors: [] };
}
