// 텐센트 클라우드 CVM 스팟. DescribeZoneInstanceConfigInfos를 리전마다 스팟(SPOTPAID)·종량제로 한 번씩 불러 짝짓습니다.
// TC3 서명 필요, 기본 꺼짐. 가격은 계정 통화 기준입니다.
import { makeOffer, missingKey } from '../offer.js';
import { tencentHeaders, mapLimit } from './sign.js';

// 인스턴스 계열 → GPU (텐센트 문서 기준). 표에 없는 계열은 건너뜁니다.
export const TENCENT_FAMILIES = {
  GN7: ['T4', 16], GN8: ['P40', 24], GN10X: ['V100 32GB', 32], GN10Xp: ['V100 32GB', 32], GT4: ['A100 40GB', 40], GNV4: ['A10', 24],
};
const HOST = 'cvm.intl.tencentcloudapi.com';
const DEFAULT_REGIONS = 'ap-hongkong,ap-singapore,ap-tokyo,ap-seoul,na-siliconvalley,eu-frankfurt';

export function tencentOffersFromQuota(spotBody, odBody, region, fetchedAt) {
  const od = new Map();
  for (const q of odBody?.Response?.InstanceTypeQuotaSet || []) od.set(`${q.Zone}|${q.InstanceType}`, q.Price?.UnitPriceDiscount);
  const best = new Map();
  for (const q of spotBody?.Response?.InstanceTypeQuotaSet || []) {
    const fam = TENCENT_FAMILIES[q.InstanceFamily];
    const count = Number(q.GpuCount || q.Gpu);
    const price = Number(q.Price?.UnitPriceDiscount ?? q.Price?.UnitPrice);
    if (!fam || !(count >= 1) || !(price > 0) || q.Status === 'SOLD_OUT') continue;
    const prev = best.get(q.InstanceType);
    if (!prev || price < prev.price) best.set(q.InstanceType, { q, price, fam, count });
  }
  return [...best.values()].map(({ q, price, fam, count }) => makeOffer({
    provider: 'tencent', instance: q.InstanceType, gpu_model: fam[0], gpu_count: count, vram_gb: fam[1],
    region: `${region} (${q.Zone})`, price_type: 'spot', price_hr: price,
    ondemand_hr: Number(od.get(`${q.Zone}|${q.InstanceType}`)) || null, note: '계정 통화 기준 가격', fetched_at: fetchedAt,
  }));
}

async function call(env, region, chargeType) {
  const body = JSON.stringify({ Filters: [{ Name: 'instance-charge-type', Values: [chargeType] }] });
  const headers = tencentHeaders({ host: HOST, service: 'cvm', action: 'DescribeZoneInstanceConfigInfos', version: '2017-03-12', region, body, secretId: env.TENCENT_SECRET_ID, secretKey: env.TENCENT_SECRET_KEY });
  const res = await fetch(`https://${HOST}/`, { method: 'POST', headers, body });
  const json = await res.json();
  if (!res.ok || json.Response?.Error) throw new Error(json.Response?.Error?.Code || `HTTP ${res.status}`);
  return json;
}

export async function collect(env) {
  if (!env.TENCENT_SECRET_ID || !env.TENCENT_SECRET_KEY) return missingKey('TENCENT_SECRET_ID / TENCENT_SECRET_KEY');
  const regions = (env.TENCENT_REGIONS || DEFAULT_REGIONS).split(',').map((s) => s.trim()).filter(Boolean);
  const fetchedAt = new Date().toISOString();
  const errors = [];
  const per = await mapLimit(regions, 3, async (region) => {
    try {
      const [spot, od] = await Promise.all([call(env, region, 'SPOTPAID'), call(env, region, 'POSTPAID_BY_HOUR').catch(() => null)]);
      return tencentOffersFromQuota(spot, od, region, fetchedAt);
    } catch (e) { errors.push(`${region}: ${e.message}`); return []; }
  });
  return { offers: per.flat(), errors };
}
