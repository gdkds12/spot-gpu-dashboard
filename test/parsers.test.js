import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalizeGpu, awsGpuSpec, azureGpuSpec, awsGpuInstanceTypes } from '../src/gpu.js';
import { parseSpotPriceXml, parseAdvisor, awsOffersForRegion } from '../src/providers/aws.js';
import { azureOffersFromItems } from '../src/providers/azure.js';
import { gcpOffersFromSkus, parseGcpGpuDescription } from '../src/providers/gcp.js';
import { vastOffersFromBundles } from '../src/providers/vast.js';
import { runpodOffersFromCatalog } from '../src/providers/runpod.js';
import { verdaOffersFromTypes } from '../src/providers/verda.js';
import { oracleOffersFromProducts } from '../src/providers/oracle.js';
import { summarize } from '../src/store.js';

const fx = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const T = '2026-12-11T10:00:00.000Z';

test('GPU 이름 정규화', () => {
  assert.equal(normalizeGpu('RTX_4090').model, 'RTX 4090');
  assert.equal(normalizeGpu('Tesla T4').model, 'T4');
  assert.equal(normalizeGpu('H100 NVL').model, 'H100 NVL');
  assert.equal(normalizeGpu('H100_SXM').model, 'H100');
  assert.equal(normalizeGpu('GH200').model, 'GH200');
  assert.equal(normalizeGpu('GB200').model, 'GB200');
  assert.equal(normalizeGpu('L40S').model, 'L40S');
  assert.equal(normalizeGpu('L4').model, 'L4');
  assert.equal(normalizeGpu('A100 80GB').model, 'A100 80GB');
  assert.equal(normalizeGpu('A100_PCIE').model, 'A100 40GB');
  assert.equal(normalizeGpu('RTX PRO 6000 Blackwell').model, 'RTX PRO 6000');
  assert.equal(normalizeGpu('RTX A6000').model, 'RTX A6000');
});

test('AWS 인스턴스 사양 표', () => {
  assert.deepEqual(awsGpuSpec('p5.48xlarge'), { model: 'H100', vram: 80, count: 8 });
  assert.deepEqual(awsGpuSpec('g6.12xlarge'), { model: 'L4', vram: 24, count: 4 });
  assert.equal(awsGpuSpec('m5.large'), null);
  assert.ok(awsGpuInstanceTypes().length > 50);
});

test('AWS: XML 파싱, AZ별 최저가, 실제 Spot Advisor 데이터로 할인율·중단 빈도', () => {
  const { items, nextToken } = parseSpotPriceXml(fx('aws-describe-spot-price-history.xml'));
  assert.equal(items.length, 4);
  assert.equal(nextToken, null);
  const advisor = parseAdvisor(JSON.parse(fx('aws-spot-advisor-sample.json')));
  const offers = awsOffersForRegion('ap-northeast-2', items, advisor, T);
  assert.equal(offers.length, 2); // m5.large는 GPU가 아니라 제외
  const g6 = offers.find((o) => o.instance === 'g6.xlarge');
  assert.equal(g6.price_hr, 0.28);
  assert.equal(g6.region, 'ap-northeast-2 (ap-northeast-2c)');
  assert.equal(g6.savings_pct, 64); // 2026-12-11에 받은 실제 Advisor 값
  assert.equal(g6.interruption, '>20%');
  assert.ok(g6.ondemand_hr > g6.price_hr);
  const p5 = offers.find((o) => o.instance === 'p5.48xlarge');
  assert.equal(p5.price_per_gpu_hr, 3);
});

test('Azure: Linux 스팟만, 온디맨드로 할인율 계산, GPU 아닌 VM 제외', () => {
  const offers = azureOffersFromItems(JSON.parse(fx('azure-retail-prices.json')).Items, T);
  assert.equal(offers.length, 2);
  const a100 = offers.find((o) => o.gpu_model === 'A100 80GB');
  assert.equal(a100.price_hr, 0.7346);
  assert.equal(a100.ondemand_hr, 3.673);
  assert.equal(a100.savings_pct, 80);
  const a10 = offers.find((o) => o.gpu_model === 'A10');
  assert.ok(a10.gpu_count < 1);
  assert.equal(azureGpuSpec('Standard_ND96isr_H100_v5').count, 8);
});

test('GCP: 스팟 GPU SKU와 온디맨드 짝짓기, 약정 SKU 제외', () => {
  assert.deepEqual(parseGcpGpuDescription('Nvidia Tesla T4 GPU attached to Spot Preemptible VMs running in Seoul'), { gpu: 'Tesla T4', spot: true, location: 'Seoul' });
  const offers = gcpOffersFromSkus(JSON.parse(fx('gcp-skus.json')).skus, T);
  assert.equal(offers.length, 2);
  const t4 = offers.find((o) => o.gpu_model === 'T4');
  assert.equal(t4.price_hr, 0.14);
  assert.equal(t4.ondemand_hr, 0.35);
  assert.equal(t4.scope, 'gpu');
  assert.equal(offers.find((o) => o.gpu_model === 'H100').price_hr, 2.25);
});

test('Vast.ai: 국가·GPU·수량별 최저 입찰가', () => {
  const offers = vastOffersFromBundles(JSON.parse(fx('vast-bundles.json')).offers, T);
  const kr = offers.filter((o) => o.gpu_model === 'RTX 4090');
  assert.equal(kr.length, 1);
  assert.equal(kr[0].price_hr, 0.21);
  assert.equal(kr[0].region, 'KR');
  assert.equal(offers.find((o) => o.gpu_model === 'H100').price_per_gpu_hr, 1.4);
  assert.equal(offers.find((o) => o.gpu_model === 'RTX 3090').price_hr, 0.3); // min_bid 0이면 dph_total
});

test('Runpod: 스팟 대신 온디맨드 비교용', () => {
  const offers = runpodOffersFromCatalog(JSON.parse(fx('runpod-catalog.json')), T);
  assert.equal(offers.length, 2);
  assert.ok(offers.every((o) => o.price_type === 'ondemand'));
});

test('Verda: 위치별 스팟 가격, CPU 인스턴스 제외', () => {
  const offers = verdaOffersFromTypes(JSON.parse(fx('verda-instance-types.json')), T);
  assert.equal(offers.length, 2);
  assert.equal(offers[1].price_per_gpu_hr, 0.95);
  assert.equal(offers[0].vram_gb, 80);
  assert.equal(offers[0].savings_pct, 60);
});

test('Oracle: 부품 번호로 P100(X7)·V100(V2)만 골라 선점형 50%', () => {
  const offers = oracleOffersFromProducts(JSON.parse(fx('oracle-products.json')), T);
  assert.equal(offers.length, 2);
  const p100 = offers.find((x) => x.gpu_model === 'P100');
  const v100 = offers.find((x) => x.gpu_model === 'V100');
  assert.equal(p100.price_hr, 0.6375);
  assert.equal(p100.ondemand_hr, 1.275);
  assert.equal(p100.instance, 'VM.GPU2 (B88518)');
  assert.equal(v100.price_hr, 1.475);
  assert.equal(v100.instance, 'VM.GPU3 (B89734)');
  assert.ok(offers.every((x) => x.vram_gb === 16 && x.savings_pct === 50));
});

test('시간별 요약: 최저가·중앙값, 나눠 쓰는 GPU 제외', () => {
  const azure = azureOffersFromItems(JSON.parse(fx('azure-retail-prices.json')).Items, T);
  const s = summarize(azure);
  assert.equal(s.length, 1);
  assert.equal(s[0].gpu_model, 'A100 80GB');
  const v = summarize(vastOffersFromBundles(JSON.parse(fx('vast-bundles.json')).offers, T));
  const r4090 = v.find((x) => x.gpu_model === 'RTX 4090');
  assert.equal(r4090.offers, 1);
});
