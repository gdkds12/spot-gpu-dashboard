// Azure Spot VM. Azure Retail Prices API는 공개(인증 없음)이며 한 페이지에 최대 1,000건입니다.
// 스팟 가격은 meterName/skuName에 "Spot"이 들어간 항목입니다.
// 같은 응답에 일반(온디맨드) 가격도 있어 할인율을 직접 계산합니다.
import { azureGpuSpec } from '../gpu.js';
import { makeOffer } from '../offer.js';

const BASE = 'https://prices.azure.com/api/retail/prices';
// GPU VM 계열: NC(연산), ND(대형 학습), NV(그래픽/가상 데스크톱)
export const AZURE_FAMILIES = ['NC', 'ND', 'NV'];

export function azureUrl(family) {
  const filter = `serviceName eq 'Virtual Machines' and priceType eq 'Consumption' and contains(armSkuName, 'Standard_${family}')`;
  return `${BASE}?api-version=2023-01-01-preview&$filter=${encodeURIComponent(filter)}`;
}

/** Retail Prices API 항목들 → offer 목록 (Linux만, Spot + 같은 SKU의 온디맨드로 할인율 계산) */
export function azureOffersFromItems(items, fetchedAt) {
  const isWindows = (it) => /windows/i.test(it.productName || '');
  const isLowPri = (it) => /low priority/i.test(`${it.meterName} ${it.skuName}`);
  const isSpot = (it) => /spot/i.test(`${it.meterName} ${it.skuName}`);
  const usable = items.filter((it) => !isWindows(it) && !isLowPri(it) && it.unitOfMeasure === '1 Hour' && (it.type === 'Consumption' || !it.type));

  const onDemand = new Map();
  for (const it of usable) {
    if (isSpot(it)) continue;
    const key = `${it.armRegionName}|${it.armSkuName}`;
    const prev = onDemand.get(key);
    if (prev == null || it.retailPrice < prev) onDemand.set(key, it.retailPrice);
  }

  const offers = [];
  const seen = new Set();
  for (const it of usable) {
    if (!isSpot(it) || !(it.retailPrice > 0)) continue;
    const spec = azureGpuSpec(it.armSkuName);
    if (!spec) continue;
    const key = `${it.armRegionName}|${it.armSkuName}`;
    if (seen.has(key)) continue;
    seen.add(key);
    offers.push(makeOffer({
      provider: 'azure', instance: it.armSkuName.replace(/^Standard_/, ''),
      gpu_model: spec.model, gpu_count: spec.count, vram_gb: spec.vram,
      region: it.armRegionName, price_type: 'spot', price_hr: it.retailPrice,
      ondemand_hr: onDemand.get(key) ?? null,
      note: spec.count < 1 ? 'GPU 일부를 나눠 쓰는 VM' : null,
      fetched_at: fetchedAt,
    }));
  }
  return offers;
}

export async function collect(env, job) {
  const family = job.split(':')[1] || 'NC';
  const fetchedAt = new Date().toISOString();
  const maxPages = Number(env.AZURE_MAX_PAGES || 45);
  let url = azureUrl(family);
  const items = [];
  const errors = [];
  let pages = 0;
  while (url && pages < maxPages) {
    const res = await fetch(url);
    if (!res.ok) { errors.push(`HTTP ${res.status} (page ${pages + 1})`); break; }
    const body = await res.json();
    items.push(...(body.Items || []));
    url = body.NextPageLink || null;
    pages++;
  }
  if (url) errors.push(`페이지 상한(${maxPages})에 걸려 일부만 수집`);
  return { offers: azureOffersFromItems(items, fetchedAt), errors };
}
