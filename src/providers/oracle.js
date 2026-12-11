// Oracle Cloud(OCI) 선점형(preemptible) 인스턴스. 모든 리전에서 온디맨드보다 50% 저렴하며,
// GPU는 VM.GPU2(P100)·VM.GPU3(V100) 계열만 지원합니다. 공개 가격표 API에서 온디맨드 가격을 읽어 절반으로 계산합니다.
import { normalizeGpu } from '../gpu.js';
import { makeOffer } from '../offer.js';

const URL = 'https://apexapps.oracle.com/pls/apex/cetools/api/v1/products/?currencyCode=USD';

function payg(item) {
  const loc = (item.currencyCodeLocalizations || []).find((c) => c.currencyCode === 'USD') || item.currencyCodeLocalizations?.[0];
  const p = (loc?.prices || []).find((x) => /PAY_AS_YOU_GO/i.test(x.model || '')) || loc?.prices?.[0];
  return p ? Number(p.value) : null;
}

export function oracleOffersFromProducts(body, fetchedAt) {
  const offers = [];
  for (const it of body.items || []) {
    const name = it.displayName || '';
    if (!/GPU/i.test(name) || !/(P100|V100)/i.test(name)) continue;
    const od = payg(it);
    if (!(od > 0)) continue;
    const { model, vram } = normalizeGpu(name);
    const shape = /V100/i.test(name) ? 'VM.GPU3' : 'VM.GPU2';
    offers.push(makeOffer({
      provider: 'oracle', instance: `${shape} (${it.partNumber || ''})`.replace(' ()', ''),
      gpu_model: model, gpu_count: 1, vram_gb: vram, region: '모든 리전 동일',
      price_type: 'spot', price_hr: od * 0.5, ondemand_hr: od, savings_pct: 50,
      note: '선점형 = 온디맨드의 50% (OCI 문서 기준 계산값)', fetched_at: fetchedAt,
    }));
  }
  return offers;
}

export async function collect() {
  const res = await fetch(URL);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const offers = oracleOffersFromProducts(await res.json(), new Date().toISOString());
  if (!offers.length) throw new Error('가격표에서 GPU 항목을 찾지 못함 (응답 형식이 바뀌었을 수 있음)');
  return { offers, errors: [] };
}
