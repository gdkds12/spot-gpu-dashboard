// SaladCloud: 개인 PC를 묶은 분산 GPU. 모든 노드가 중단될 수 있고, 'batch' 우선순위가 가장 싼 스팟 성격 요금입니다.
// 'high'는 다른 작업에 밀리지 않는 요금이라 온디맨드 비교값으로 씁니다. API 키와 조직 이름 필요.
import { normalizeGpu } from '../gpu.js';
import { makeOffer, missingKey } from '../offer.js';

export function saladOffersFromClasses(body, fetchedAt) {
  const offers = [];
  for (const c of body.items || []) {
    const { model, vram } = normalizeGpu(c.name);
    const price = (p) => Number((c.prices || []).find((x) => x.priority === p)?.price) || null;
    const batch = price('batch') ?? price('low');
    if (!(batch > 0)) continue;
    const count = Number(c.gpu_count) || 1;
    offers.push(makeOffer({
      provider: 'salad', instance: `${c.name}${c.gpu_class_type === 'secure' ? ' (secure)' : ''}`, gpu_model: model, gpu_count: count,
      vram_gb: vram, region: 'Salad 분산 노드', price_type: 'spot', price_hr: batch * count,
      ondemand_hr: price('high') ? price('high') * count : null, scope: 'gpu',
      note: 'batch 우선순위 요금 · vCPU·메모리 별도 · 노드는 언제든 끊길 수 있음', fetched_at: fetchedAt,
    }));
  }
  return offers;
}

export async function collect(env) {
  if (!env.SALAD_API_KEY || !env.SALAD_ORGANIZATION) return missingKey('SALAD_API_KEY / SALAD_ORGANIZATION');
  const url = `https://api.salad.com/api/public/organizations/${encodeURIComponent(env.SALAD_ORGANIZATION)}/gpu-classes`;
  const res = await fetch(url, { headers: { 'Salad-Api-Key': env.SALAD_API_KEY } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return { offers: saladOffersFromClasses(await res.json(), new Date().toISOString()), errors: [] };
}
