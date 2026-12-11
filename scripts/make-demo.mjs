// 테스트 픽스처로 예시 데이터를 만듭니다(실제 가격 아님).
// 사용: node scripts/make-demo.mjs sql  > /tmp/seed.sql   (로컬 D1 채우기)
//      node scripts/make-demo.mjs js   > demo-data.js     (미리보기용)
import { readFileSync } from 'node:fs';
import { parseSpotPriceXml, parseAdvisor, awsOffersForRegion } from '../src/providers/aws.js';
import { azureOffersFromItems } from '../src/providers/azure.js';
import { gcpOffersFromSkus } from '../src/providers/gcp.js';
import { vastOffersFromBundles } from '../src/providers/vast.js';
import { runpodOffersFromCatalog } from '../src/providers/runpod.js';
import { verdaOffersFromTypes } from '../src/providers/verda.js';
import { oracleOffersFromProducts } from '../src/providers/oracle.js';
import { shadeformOffersFromTypes } from '../src/providers/shadeform.js';
import { hyperstackOffersFromPricebook } from '../src/providers/hyperstack.js';
import { saladOffersFromClasses } from '../src/providers/salad.js';
import { novitaOffersFromProducts } from '../src/providers/novita.js';
import { beamOffersFromMarkdown } from '../src/providers/beam.js';
import { summarize, hourKey } from '../src/store.js';

const fx = (n) => readFileSync(new URL(`../test/fixtures/${n}`, import.meta.url), 'utf8');
const now = new Date();
const T = now.toISOString();
const byJob = {
  aws: awsOffersForRegion('ap-northeast-2', parseSpotPriceXml(fx('aws-describe-spot-price-history.xml')).items, parseAdvisor(JSON.parse(fx('aws-spot-advisor-sample.json'))), T),
  'azure:NC': azureOffersFromItems(JSON.parse(fx('azure-retail-prices.json')).Items, T).filter((o) => o.instance.startsWith('NC')),
  'azure:NV': azureOffersFromItems(JSON.parse(fx('azure-retail-prices.json')).Items, T).filter((o) => o.instance.startsWith('NV')),
  gcp: gcpOffersFromSkus(JSON.parse(fx('gcp-skus.json')).skus, T),
  oracle: oracleOffersFromProducts(JSON.parse(fx('oracle-products.json')), T),
  vast: vastOffersFromBundles(JSON.parse(fx('vast-bundles.json')).offers, T),
  verda: verdaOffersFromTypes(JSON.parse(fx('verda-instance-types.json')), T),
  runpod: runpodOffersFromCatalog(JSON.parse(fx('runpod-catalog.json')), T),
  shadeform: shadeformOffersFromTypes(JSON.parse(fx('shadeform-types.json')), T),
  hyperstack: hyperstackOffersFromPricebook(JSON.parse(fx('hyperstack-pricebook.json')), T),
  salad: saladOffersFromClasses(JSON.parse(fx('salad-gpu-classes.json')), T),
  novita: novitaOffersFromProducts(JSON.parse(fx('novita-products.json')), T).offers,
  beam: beamOffersFromMarkdown(fx('beam-pricing.md'), T).offers,
};
// 기본 설정처럼 AWS·GCP는 뺍니다 (모두 보려면 DEMO_ALL=1)
if (process.env.DEMO_ALL !== '1') { delete byJob.aws; delete byJob.gcp; }
// 72시간치 가짜 추이: 결정적인 사인파 흔들림
const history = [];
for (let h = 71; h >= 0; h--) {
  const d = new Date(now.getTime() - h * 3600e3);
  for (const [job, offers] of Object.entries(byJob)) {
    for (const s of summarize(offers)) {
      const wobble = 1 + 0.12 * Math.sin((h + job.length * 3) / 7) + 0.05 * Math.sin(h / 2.3);
      history.push({ hour: hourKey(d), job, provider: job.split(':')[0], gpu_model: s.gpu_model, price_type: s.price_type, min_gpu_hr: Math.round(s.min * wobble * 10000) / 10000, offers: s.offers });
    }
  }
}
const q = (s) => (s == null ? 'NULL' : `'${String(s).replace(/'/g, "''")}'`);
const jobs = Object.entries(byJob).map(([job, offers]) => ({ job, provider: job.split(':')[0], fetched_at: T, checked_at: T, status: 'ok', message: null, offer_count: offers.length }));
jobs.push({ job: 'azure:ND', provider: 'azure', fetched_at: null, checked_at: T, status: 'error', message: '예시: HTTP 503', offer_count: 0 });

if (process.argv[2] === 'sql') {
  console.log('DELETE FROM snapshots; DELETE FROM price_history;');
  for (const j of jobs) console.log(`INSERT INTO snapshots VALUES (${q(j.job)},${q(j.provider)},${q(j.fetched_at)},${q(j.checked_at)},${q(j.status)},${q(j.message)},${j.offer_count},${q(JSON.stringify(byJob[j.job] || []))});`);
  for (const r of history) console.log(`INSERT INTO price_history VALUES (${q(r.hour)},${q(r.job)},${q(r.provider)},${q(r.gpu_model)},${q(r.price_type)},${r.min_gpu_hr},NULL,${r.offers});`);
} else {
  const offers = Object.values(byJob).flat();
  console.log(`window.DEMO_DATA = (() => {
  const offers = ${JSON.stringify({ generated_at: T, jobs, offers })};
  const hist = ${JSON.stringify(history.filter((r) => r.price_type === 'spot').map((r) => [r.hour, r.provider, r.gpu_model, r.min_gpu_hr]))};
  return { offers, history: (gpu, days) => {
    const m = new Map();
    for (const [hour, provider, g, v] of hist) { if (g !== gpu) continue; const k = hour + provider; if (!m.has(k) || m.get(k).min_gpu_hr > v) m.set(k, { hour, provider, min_gpu_hr: v }); }
    return Promise.resolve({ points: [...m.values()].sort((a, b) => a.hour.localeCompare(b.hour)) });
  } };
})();`);
}
