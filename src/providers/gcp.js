// Google Cloud Spot VM. Cloud Billing Catalog API(무료, API 키 필요)에서 Compute Engine SKU를 읽습니다.
// GPU 스팟 SKU 이름 예: "Nvidia Tesla T4 GPU attached to Spot Preemptible VMs running in Seoul"
// 가격은 GPU 1개·1시간 기준이며 VM의 vCPU·메모리 가격은 따로 붙습니다(scope: 'gpu').
import { normalizeGpu } from '../gpu.js';
import { makeOffer, missingKey } from '../offer.js';

const COMPUTE_SERVICE = '6F81-5844-456A';

function unitPrice(sku) {
  const pi = sku.pricingInfo?.[0]?.pricingExpression;
  if (!pi || pi.usageUnit !== 'h') return null;
  const tiers = pi.tieredRates || [];
  const tier = tiers[tiers.length - 1] || tiers[0];
  if (!tier) return null;
  const u = tier.unitPrice || {};
  return Number(u.units || 0) + Number(u.nanos || 0) / 1e9;
}

const RE_ATTACHED = /^(?:Nvidia|NVIDIA|AMD)\s+(.+?)\s+GPU\s+attached to (Spot Preemptible|Preemptible)?\s*VMs running in (.+)$/i;
const RE_LEGACY = /^(Spot Preemptible|Preemptible)?\s*(?:Nvidia|NVIDIA|AMD)\s+(.+?)\s+GPU running in (.+)$/i;

/** SKU 설명 → {gpu, spot, location} 또는 null */
export function parseGcpGpuDescription(desc) {
  let m = RE_ATTACHED.exec(desc);
  if (m) return { gpu: m[1], spot: /preemptible/i.test(m[2] || ''), location: m[3] };
  m = RE_LEGACY.exec(desc);
  if (m) return { gpu: m[2], spot: /preemptible/i.test(m[1] || ''), location: m[3] };
  return null;
}

export function gcpOffersFromSkus(skus, fetchedAt) {
  const onDemand = new Map();
  const spot = [];
  for (const sku of skus) {
    if (sku.category?.resourceGroup && !/GPU/i.test(sku.category.resourceGroup) && !/GPU/.test(sku.description)) continue;
    if (/commit|reserv|DWS|calendar|flex/i.test(sku.description)) continue;
    const d = parseGcpGpuDescription(sku.description || '');
    if (!d) continue;
    const price = unitPrice(sku);
    if (!(price > 0)) continue;
    const { model, vram } = normalizeGpu(d.gpu);
    const key = `${model}|${d.location}`;
    if (d.spot) spot.push({ model, vram, location: d.location, price, sku });
    else if (!onDemand.has(key) || onDemand.get(key) > price) onDemand.set(key, price);
  }
  const best = new Map();
  for (const s of spot) {
    const key = `${s.model}|${s.location}`;
    if (!best.has(key) || best.get(key).price > s.price) best.set(key, s);
  }
  return [...best.values()].map((s) => makeOffer({
    provider: 'gcp', instance: `${s.model} (GPU)`, gpu_model: s.model, gpu_count: 1, vram_gb: s.vram,
    region: s.location, price_type: 'spot', price_hr: s.price,
    ondemand_hr: onDemand.get(`${s.model}|${s.location}`) ?? null,
    scope: 'gpu', note: 'GPU 가격만 (vCPU·메모리 별도)', fetched_at: fetchedAt,
  }));
}

export async function collect(env) {
  if (!env.GCP_API_KEY) return missingKey('GCP_API_KEY');
  const fetchedAt = new Date().toISOString();
  const skus = [];
  let token = '';
  for (let page = 0; page < 30; page++) {
    const url = `https://cloudbilling.googleapis.com/v1/services/${COMPUTE_SERVICE}/skus?currencyCode=USD&pageSize=5000&key=${encodeURIComponent(env.GCP_API_KEY)}${token ? `&pageToken=${encodeURIComponent(token)}` : ''}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const body = await res.json();
    for (const s of body.skus || []) if (/GPU/.test(s.description || '')) skus.push(s);
    token = body.nextPageToken;
    if (!token) break;
  }
  return { offers: gcpOffersFromSkus(skus, fetchedAt), errors: [] };
}
