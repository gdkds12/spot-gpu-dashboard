// Oracle Cloud(OCI) 선점형(preemptible) 인스턴스. 모든 리전에서 온디맨드보다 50% 저렴하며,
// GPU는 VM.GPU2(P100)·VM.GPU3(V100) 계열만 지원합니다. 공개 가격표 API에서 온디맨드 가격을 읽어 절반으로 계산합니다.
//
// 가격표의 GPU 항목 이름에는 GPU 모델이 들어 있지 않습니다("Compute - GPU Standard - X7", "GPU Standard - V2").
// 그래서 이름 대신 부품 번호(partNumber)로 고릅니다. 대응 근거는 README의 Oracle 항목에 있습니다.
//   B88518 "GPU Standard - X7" → P100 (VM.GPU2)
//   B89734 "GPU Standard - V2" → V100 (VM.GPU3)
import { makeOffer } from '../offer.js';

const URL = 'https://apexapps.oracle.com/pls/apex/cetools/api/v1/products/?currencyCode=USD';

export const ORACLE_GPU_PARTS = {
  B88518: { gpu_model: 'P100', vram_gb: 16, shape: 'VM.GPU2' },
  B89734: { gpu_model: 'V100', vram_gb: 16, shape: 'VM.GPU3' },
};

function payg(item) {
  const loc = (item.currencyCodeLocalizations || []).find((c) => c.currencyCode === 'USD') || item.currencyCodeLocalizations?.[0];
  const p = (loc?.prices || []).find((x) => /PAY_AS_YOU_GO/i.test(x.model || '')) || loc?.prices?.[0];
  return p ? Number(p.value) : null;
}

export function oracleOffersFromProducts(body, fetchedAt) {
  const offers = [];
  for (const it of body.items || []) {
    const part = ORACLE_GPU_PARTS[String(it.partNumber || '').trim().toUpperCase()];
    if (!part) continue;
    const od = payg(it);
    if (!(od > 0)) continue;
    offers.push(makeOffer({
      provider: 'oracle', instance: `${part.shape} (${it.partNumber})`,
      gpu_model: part.gpu_model, gpu_count: 1, vram_gb: part.vram_gb, region: '모든 리전 동일',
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
  if (!offers.length) throw new Error(`가격표에서 GPU 부품 번호(${Object.keys(ORACLE_GPU_PARTS).join(', ')})를 찾지 못함 (번호나 응답 형식이 바뀌었을 수 있음)`);
  return { offers, errors: [] };
}
