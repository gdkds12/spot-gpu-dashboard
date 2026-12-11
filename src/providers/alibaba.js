// 알리바바 클라우드 ECS 스팟. DescribeSpotPriceHistory(서명 필요)는 인스턴스 타입마다 따로 불러야 해서
// 아래 표의 GPU 타입 × 리전만 조회합니다. 키 필요, 기본 꺼짐.
import { makeOffer, missingKey } from '../offer.js';
import { alibabaSignedQuery, mapLimit } from './sign.js';

// [인스턴스 타입, GPU 모델, GPU 수, GPU당 VRAM] — 알리바바 문서 기준. 새 타입은 여기에 추가.
export const ALIBABA_GPU_TYPES = [
  ['ecs.gn6i-c4g1.xlarge', 'T4', 1, 16], ['ecs.gn6i-c8g1.2xlarge', 'T4', 1, 16], ['ecs.gn6i-c16g1.4xlarge', 'T4', 1, 16],
  ['ecs.gn6i-c24g1.12xlarge', 'T4', 2, 16], ['ecs.gn6i-c24g1.24xlarge', 'T4', 4, 16],
  ['ecs.gn6v-c8g1.2xlarge', 'V100', 1, 16], ['ecs.gn6v-c8g1.8xlarge', 'V100', 4, 16], ['ecs.gn6v-c8g1.16xlarge', 'V100', 8, 16],
  ['ecs.gn6e-c12g1.3xlarge', 'V100 32GB', 1, 32],
  ['ecs.gn7i-c8g1.2xlarge', 'A10', 1, 24], ['ecs.gn7i-c16g1.4xlarge', 'A10', 1, 24], ['ecs.gn7i-c32g1.8xlarge', 'A10', 1, 24],
  ['ecs.gn7i-c32g1.16xlarge', 'A10', 2, 24], ['ecs.gn7i-c32g1.32xlarge', 'A10', 4, 24],
];
const DEFAULT_REGIONS = 'cn-hongkong,ap-southeast-1,ap-northeast-1,us-west-1,eu-central-1';

/** 응답 → 그 타입의 존별 최신가 중 최저 */
export function alibabaOfferFromHistory(body, region, spec, fetchedAt) {
  const latest = new Map();
  for (const p of body.SpotPrices?.SpotPriceType || []) {
    const prev = latest.get(p.ZoneId);
    if (!prev || p.Timestamp > prev.Timestamp) latest.set(p.ZoneId, p);
  }
  let best = null;
  for (const p of latest.values()) if (Number(p.SpotPrice) > 0 && (!best || Number(p.SpotPrice) < Number(best.SpotPrice))) best = p;
  if (!best) return null;
  const [type, model, count, vram] = spec;
  return makeOffer({
    provider: 'alibaba', instance: type.replace(/^ecs\./, ''), gpu_model: model, gpu_count: count, vram_gb: vram,
    region: `${region} (${best.ZoneId})`, price_type: 'spot', price_hr: Number(best.SpotPrice),
    ondemand_hr: Number(best.OriginPrice) || null, note: '계정 통화 기준 가격', fetched_at: fetchedAt,
  });
}

export async function collect(env) {
  if (!env.ALIBABA_ACCESS_KEY_ID || !env.ALIBABA_ACCESS_KEY_SECRET) return missingKey('ALIBABA_ACCESS_KEY_ID / ALIBABA_ACCESS_KEY_SECRET');
  const regions = (env.ALIBABA_REGIONS || DEFAULT_REGIONS).split(',').map((s) => s.trim()).filter(Boolean);
  const fetchedAt = new Date().toISOString();
  const start = new Date(Date.now() - 3 * 3600e3).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const jobs = regions.flatMap((r) => ALIBABA_GPU_TYPES.map((spec) => [r, spec]));
  const errors = new Map();
  const results = await mapLimit(jobs, 5, async ([region, spec]) => {
    const q = alibabaSignedQuery({
      Action: 'DescribeSpotPriceHistory', Version: '2014-05-26', RegionId: region, NetworkType: 'vpc',
      InstanceType: spec[0], OSType: 'linux', StartTime: start,
    }, env.ALIBABA_ACCESS_KEY_ID, env.ALIBABA_ACCESS_KEY_SECRET);
    try {
      const res = await fetch(`https://ecs.${region}.aliyuncs.com/?${q}`);
      const body = await res.json();
      if (!res.ok) { errors.set(body.Code || `HTTP ${res.status}`, (errors.get(body.Code) || 0) + 1); return null; }
      return alibabaOfferFromHistory(body, region, spec, fetchedAt);
    } catch (e) { errors.set(e.message, (errors.get(e.message) || 0) + 1); return null; }
  });
  const offers = results.filter(Boolean);
  // 그 리전에서 팔지 않는 타입은 오류가 나는 게 정상이라, 결과가 하나도 없을 때만 오류로 알립니다.
  return { offers, errors: offers.length ? [] : [...errors].map(([k, n]) => `${k} ×${n}`) };
}
