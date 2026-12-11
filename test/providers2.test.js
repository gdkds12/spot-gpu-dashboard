import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { shadeformOffersFromTypes } from '../src/providers/shadeform.js';
import { hyperstackOffersFromPricebook } from '../src/providers/hyperstack.js';
import { saladOffersFromClasses } from '../src/providers/salad.js';
import { novitaOffersFromProducts } from '../src/providers/novita.js';
import { alibabaOfferFromHistory, ALIBABA_GPU_TYPES } from '../src/providers/alibaba.js';
import { tencentOffersFromQuota } from '../src/providers/tencent.js';
import { alibabaSignedQuery, tencentHeaders, mapLimit } from '../src/providers/sign.js';

const fx = (n) => JSON.parse(readFileSync(new URL(`./fixtures/${n}`, import.meta.url), 'utf8'));
const T = '2026-12-11T10:00:00Z';

test('Shadeform: spot 항목만, 재고 없는 지역 제외, 센트 → 달러', () => {
  const o = shadeformOffersFromTypes(fx('shadeform-types.json'), T);
  assert.equal(o.length, 2);
  const a6000 = o.find((x) => x.gpu_model === 'RTX A6000');
  assert.equal(a6000.price_hr, 0.6);
  assert.equal(a6000.savings_pct, 40);
  const h100 = o.find((x) => x.gpu_model === 'H100');
  assert.equal(h100.price_per_gpu_hr, 1.6);
  assert.match(h100.region, /US West 1/);
});

test('Hyperstack: -spot 항목만, 같은 이름 온디맨드와 짝, GPU 아닌 항목 제외', () => {
  const o = hyperstackOffersFromPricebook(fx('hyperstack-pricebook.json'), T);
  assert.deepEqual(o.map((x) => x.gpu_model).sort(), ['A100 80GB', 'RTX A6000']);
  assert.equal(o.find((x) => x.gpu_model === 'A100 80GB').savings_pct, 20);
});

test('Salad: batch 요금을 스팟으로, high를 비교값으로', () => {
  const o = saladOffersFromClasses(fx('salad-gpu-classes.json'), T);
  assert.equal(o.length, 2);
  const r = o.find((x) => x.gpu_model === 'RTX 4090');
  assert.equal(r.price_hr, 0.18);
  assert.equal(r.ondemand_hr, 0.3);
  assert.equal(r.scope, 'gpu');
});

test('Novita: 스팟 가격 있는 상품만, 단위가 이상한 값은 버림', () => {
  const { offers, odd } = novitaOffersFromProducts(fx('novita-products.json'), T);
  assert.equal(offers.length, 2);
  assert.equal(odd, 1);
  const a = offers.find((x) => x.gpu_model === 'A100 80GB');
  assert.equal(a.price_hr, 0.8);
  assert.equal(a.savings_pct, 50);
});

test('Alibaba: 존별 최신가 중 최저, 서명은 공식 문서 예시와 일치', () => {
  const spec = ALIBABA_GPU_TYPES.find((s) => s[0] === 'ecs.gn7i-c8g1.2xlarge');
  const o = alibabaOfferFromHistory(fx('alibaba-spot-history.json'), 'ap-southeast-1', spec, T);
  assert.equal(o.price_hr, 0.55);
  assert.match(o.region, /1b/);
  assert.equal(o.gpu_model, 'A10');
  // 알리바바 문서의 서명 예시 (AccessKeySecret testsecret)
  const q = alibabaSignedQuery({ Action: 'DescribeRegions', Version: '2014-05-26', Format: 'XML' }, 'testid', 'testsecret',
    { timestamp: '2016-02-23T12:46:24Z', nonce: '3ee8c1b8-83d3-44af-a94f-4e0ad82fd6cf' });
  assert.equal(decodeURIComponent(q.split('&')[0].slice('Signature='.length)), 'OLeaidS1JvxuMvnyHOwuJ+uX5qY=');
});

test('Tencent: GPU 계열만, 나눠 쓰는 vGPU 제외, 존 중 최저가와 종량제 짝', () => {
  const f = fx('tencent-zone-configs.json');
  const o = tencentOffersFromQuota(f.spot, f.ondemand, 'ap-singapore', T);
  assert.equal(o.length, 1);
  assert.equal(o[0].gpu_model, 'T4');
  assert.equal(o[0].price_hr, 0.33);
  assert.equal(o[0].ondemand_hr, 1.2);
  const h = tencentHeaders({ host: 'cvm.intl.tencentcloudapi.com', service: 'cvm', action: 'DescribeZoneInstanceConfigInfos', version: '2017-03-12', region: 'ap-seoul', body: '{}', secretId: 'id', secretKey: 'key', timestamp: 1765447200 });
  assert.match(h.authorization, /^TC3-HMAC-SHA256 Credential=id\/2025-12-11\/cvm\/tc3_request, SignedHeaders=content-type;host;x-tc-action, Signature=[0-9a-f]{64}$/);
});

test('mapLimit: 순서 유지, 동시 실행 수 제한', async () => {
  let live = 0; let peak = 0;
  const out = await mapLimit([1, 2, 3, 4, 5, 6], 2, async (x) => { live++; peak = Math.max(peak, live); await new Promise((r) => setTimeout(r, 5)); live--; return x * 2; });
  assert.deepEqual(out, [2, 4, 6, 8, 10, 12]);
  assert.equal(peak, 2);
});

import { beamOffersFromMarkdown, parseBeamPrice } from '../src/providers/beam.js';
const md = (n) => readFileSync(new URL(`./fixtures/${n}`, import.meta.url), 'utf8');

test('Beam: 스팟 표만, last 행 제외, 온디맨드 짝짓기, spot 표시 칸은 비교값에서 제외', () => {
  const { offers, stale } = beamOffersFromMarkdown(md('beam-pricing.md'), T);
  assert.equal(stale, 1);
  assert.deepEqual(offers.map((x) => x.gpu_model).sort(), ['A100 40GB', 'A100 80GB', 'B300', 'H100', 'L40S', 'V100']);
  const h100 = offers.find((x) => x.gpu_model === 'H100');
  assert.equal(h100.gpu_count, 8);
  assert.equal(h100.price_per_gpu_hr, 1.2);
  assert.equal(h100.price_hr, 9.6);
  assert.equal(h100.savings_pct, 60);
  assert.equal(offers.find((x) => x.gpu_model === 'B300').ondemand_hr, null);
  assert.equal(offers.find((x) => x.gpu_model === 'V100').vram_gb, 16);
  assert.ok(offers.every((x) => x.provider === 'beam' && x.price_type === 'spot'));
});

test('Beam: VRAM 칸이 빈 온디맨드 행이 같은 이름의 용량 있는 행을 덮어쓰지 않음', () => {
  const { offers } = beamOffersFromMarkdown(md('beam-pricing.md'), T);
  const a100 = offers.find((x) => x.gpu_model === 'A100 40GB');
  assert.equal(a100.ondemand_hr, 1.97); // 빈 칸 "A100" 행의 $1.71이 아님
  assert.equal(a100.savings_pct, 49);
  // 순서를 바꿔도(빈 행이 먼저) 같은 결과
  const swapped = md('beam-pricing.md').replace('| A100 40GB | 40 GB | 1 | from $1.97/hr |\n', '').replace('| A100 | | 1 | from $1.71/hr |\n', '| A100 | | 1 | from $1.71/hr |\n| A100 40GB | 40 GB | 1 | from $1.97/hr |\n');
  assert.equal(beamOffersFromMarkdown(swapped, T).offers.find((x) => x.gpu_model === 'A100 40GB').ondemand_hr, 1.97);
  // 용량 있는 행이 없으면 빈 행 값을 그대로 씀
  const onlyGeneric = md('beam-pricing.md').replace('| A100 40GB | 40 GB | 1 | from $1.97/hr |\n', '');
  assert.equal(beamOffersFromMarkdown(onlyGeneric, T).offers.find((x) => x.gpu_model === 'A100 40GB').ondemand_hr, 1.71);
});

test('Beam: 가격 칸 읽기', () => {
  assert.deepEqual(parseBeamPrice('from $1.10/hr'), { kind: 'from', price: 1.1, spot: false });
  assert.deepEqual(parseBeamPrice('last $0.59/hr'), { kind: 'last', price: 0.59, spot: false });
  assert.equal(parseBeamPrice('문의'), null);
});

test('Beam: 표 형식이 바뀌면 오류', () => {
  assert.throws(() => beamOffersFromMarkdown('# Pricing\n\nH100 from $1.10/hr\n', T), /스팟 표를 읽지 못함/);
  assert.throws(() => beamOffersFromMarkdown('<html>Not found</html>', T), /스팟 표를 읽지 못함/);
});
