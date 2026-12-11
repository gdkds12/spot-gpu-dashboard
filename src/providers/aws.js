// AWS EC2 스팟.
// 현재 스팟 가격은 서명된 EC2 API(DescribeSpotPriceHistory)로만 정확히 받을 수 있습니다.
// (예전 공개 피드 spot.js는 2024년 5월 이후 갱신이 멈췄으므로 쓰지 않습니다.)
// 공개 Spot Advisor 데이터에서 온디맨드 대비 할인율과 중단 빈도를 붙입니다.
import { AwsClient } from 'aws4fetch';
import { awsGpuSpec, awsGpuInstanceTypes } from '../gpu.js';
import { makeOffer, missingKey } from '../offer.js';

const ADVISOR_URL = 'https://spot-bid-advisor.s3.amazonaws.com/spot-advisor-data.json';
const DEFAULT_REGIONS = [
  'us-east-1', 'us-east-2', 'us-west-2', 'ca-central-1',
  'eu-west-1', 'eu-central-1', 'eu-north-1',
  'ap-northeast-1', 'ap-northeast-2', 'ap-southeast-1', 'ap-southeast-2', 'ap-south-1',
];

/** DescribeSpotPriceHistory XML → [{instanceType, az, price, timestamp}] */
export function parseSpotPriceXml(xml) {
  const items = [];
  const re = /<item>([\s\S]*?)<\/item>/g;
  let m;
  while ((m = re.exec(xml))) {
    const get = (tag) => {
      const r = new RegExp(`<${tag}>([^<]*)</${tag}>`).exec(m[1]);
      return r ? r[1] : null;
    };
    items.push({
      instanceType: get('instanceType'),
      az: get('availabilityZone'),
      product: get('productDescription'),
      price: Number(get('spotPrice')),
      timestamp: get('timestamp'),
    });
  }
  const next = /<nextToken>([^<]+)<\/nextToken>/.exec(xml);
  return { items, nextToken: next ? next[1] : null };
}

/** Spot Advisor JSON → Map("region|type" → {savings, interruption}) */
export function parseAdvisor(json) {
  const labels = (json.ranges || []).map((r) => r.label);
  const map = new Map();
  for (const [region, byOs] of Object.entries(json.spot_advisor || {})) {
    const linux = byOs.Linux || {};
    for (const [type, v] of Object.entries(linux)) {
      map.set(`${region}|${type}`, { savings: v.s, interruption: labels[v.r] ?? null });
    }
  }
  return map;
}

/** 리전 하나의 GPU 인스턴스 스팟 가격을 AZ별 최저가로 묶어 offer로 만듭니다. */
export function awsOffersForRegion(region, items, advisor, fetchedAt) {
  const best = new Map();
  for (const it of items) {
    if (!it.instanceType || !Number.isFinite(it.price)) continue;
    const prev = best.get(it.instanceType);
    if (!prev || it.price < prev.price) best.set(it.instanceType, it);
  }
  const offers = [];
  for (const [type, it] of best) {
    const spec = awsGpuSpec(type);
    if (!spec) continue;
    const adv = advisor?.get(`${region}|${type}`);
    const savings = adv?.savings ?? null;
    offers.push(makeOffer({
      provider: 'aws', instance: type, gpu_model: spec.model, gpu_count: spec.count, vram_gb: spec.vram,
      region: `${region} (${it.az})`, price_type: 'spot', price_hr: it.price,
      ondemand_hr: savings != null && savings < 100 ? round(it.price / (1 - savings / 100)) : null,
      savings_pct: savings, interruption: adv?.interruption ?? null,
      note: savings != null ? '온디맨드 가격은 Spot Advisor 할인율로 역산한 추정치' : null,
      fetched_at: fetchedAt,
    }));
  }
  return offers;
}

function round(x) { return Math.round(x * 10000) / 10000; }

export async function collect(env) {
  if (!env.AWS_ACCESS_KEY_ID || !env.AWS_SECRET_ACCESS_KEY) return missingKey('AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY');
  const fetchedAt = new Date().toISOString();
  const aws = new AwsClient({ accessKeyId: env.AWS_ACCESS_KEY_ID, secretAccessKey: env.AWS_SECRET_ACCESS_KEY, service: 'ec2' });
  const regions = (env.AWS_REGIONS || DEFAULT_REGIONS.join(',')).split(',').map((s) => s.trim()).filter(Boolean);
  const types = awsGpuInstanceTypes();

  let advisor = null;
  try {
    const r = await fetch(ADVISOR_URL);
    if (r.ok) advisor = parseAdvisor(await r.json());
  } catch { /* 할인율 없이 진행 */ }

  const offers = [];
  const errors = [];
  for (const region of regions) {
    try {
      let token = null;
      const items = [];
      for (let page = 0; page < 3; page++) {
        const params = new URLSearchParams({ Action: 'DescribeSpotPriceHistory', Version: '2016-11-15', StartTime: fetchedAt, MaxResults: '1000' });
        params.set('ProductDescription.1', 'Linux/UNIX');
        types.forEach((t, i) => params.set(`InstanceType.${i + 1}`, t));
        if (token) params.set('NextToken', token);
        const res = await aws.fetch(`https://ec2.${region}.amazonaws.com/`, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: params.toString(),
          aws: { region },
        });
        const text = await res.text();
        if (!res.ok) throw new Error(`HTTP ${res.status} ${/<Code>([^<]+)<\/Code>/.exec(text)?.[1] || ""}`.trim());
        const parsed = parseSpotPriceXml(text);
        items.push(...parsed.items);
        token = parsed.nextToken;
        if (!token) break;
      }
      offers.push(...awsOffersForRegion(region, items, advisor, fetchedAt));
    } catch (e) {
      errors.push(`${region}: ${e.message}`);
    }
  }
  return { offers, errors };
}
