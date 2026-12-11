// Beam (beam.cloud): 가격 API는 문서에 없고, https://www.beam.cloud/pricing.md 에 GPU별 온디맨드·스팟 표가 Markdown으로 공개돼 있습니다. 키 필요 없음.
// 표의 "from $x/hr"는 지금 재고 중 가장 싼 머신의 GPU 1개 가격, "last $x/hr"는 마지막으로 재고가 있던 때의 가격입니다.
// 비교 대상은 지금 빌릴 수 있는 가격이라 "last" 스팟 행은 넣지 않습니다.
// 페이지 형식이 바뀌어 스팟 표를 못 읽으면 오류를 던져 대시보드에 실패로 표시되고, 이전 가격은 그대로 남습니다.
import { normalizeGpu } from '../gpu.js';
import { makeOffer } from '../offer.js';

export const BEAM_PRICING_URL = 'https://www.beam.cloud/pricing.md';

const cells = (line) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
const isSeparator = (line) => /^\|?\s*:?-{3,}/.test(line.trim());

/** "from $1.10/hr" → { kind: 'from', price: 1.1, spot: false } */
export function parseBeamPrice(cell) {
  const m = String(cell || '').match(/\$\s*([\d,]+(?:\.\d+)?)/);
  if (!m) return null;
  const kind = /\blast\b/i.test(cell) ? 'last' : 'from';
  return { kind, price: Number(m[1].replace(/,/g, '')), spot: /\bspot\b/i.test(cell) };
}

/** Markdown 본문 → { spot: [...], ondemand: [...] } 행 목록 */
export function parseBeamTables(md) {
  const out = { spot: [], ondemand: [] };
  let section = null;
  let cols = null;
  for (const raw of String(md || '').split(/\r?\n/)) {
    const line = raw.trim();
    const h = line.match(/^#{1,6}\s+(.*)$/);
    if (h) {
      if (/spot|interruptible/i.test(h[1])) section = 'spot';
      else if (/on.?demand/i.test(h[1])) section = 'ondemand';
      cols = null;
      continue;
    }
    if (!line.startsWith('|')) { cols = null; continue; }
    if (isSeparator(line)) continue;
    const c = cells(line);
    if (!cols) {
      const find = (re) => c.findIndex((x) => re.test(x));
      const gpu = find(/^gpu$|^gpu type$|^gpu model$/i);
      const price = find(/price/i);
      // GPU 이름과 가격 열이 있는 표만 GPU 가격표로 봅니다 (CPU·저장소 표는 건너뜀).
      cols = gpu >= 0 && price >= 0 ? { gpu, price, vram: find(/vram|memory/i), count: find(/gpus?\s*(per|\/)\s*machine|gpu count/i) } : { skip: true };
      continue;
    }
    if (cols.skip || !section) continue;
    const name = c[cols.gpu];
    const p = parseBeamPrice(c[cols.price]);
    if (!name || !p) continue;
    const vram = cols.vram >= 0 ? Number((c[cols.vram] || '').match(/[\d.]+/)?.[0]) || null : null;
    const count = cols.count >= 0 ? Number((c[cols.count] || '').match(/\d+/)?.[0]) || null : null;
    out[section].push({ name, vram, count, ...p });
  }
  return out;
}

export function beamOffersFromMarkdown(md, fetchedAt) {
  const { spot, ondemand } = parseBeamTables(md);
  if (!spot.length) throw new Error('Beam 가격 페이지에서 스팟 표를 읽지 못함 (페이지 형식이 바뀐 것 같습니다)');
  const keyOf = (r) => normalizeGpu(gpuLabel(r)).model;
  // 온디맨드 표에서 'spot'으로 표시된 칸은 스팟 가격으로 대신 채운 값이라 비교값으로 쓰지 않습니다.
  // "A100"처럼 VRAM 칸이 빈 행도 정규화하면 "A100 40GB"와 같은 이름이 됩니다.
  // 용량이 확실한 행(이름이나 VRAM 칸에 용량이 있음)이 있으면 그 값을 쓰고, 빈 행으로 덮어쓰지 않습니다.
  const od = new Map();
  for (const r of ondemand) {
    if (r.spot || r.kind !== 'from') continue;
    const key = keyOf(r);
    const specific = hasCapacity(r);
    const prev = od.get(key);
    if (!prev || (specific && !prev.specific)) od.set(key, { price: r.price, specific });
  }
  const offers = [];
  let stale = 0;
  for (const r of spot) {
    if (r.kind === 'last') { stale++; continue; }
    const { model, vram } = normalizeGpu(gpuLabel(r));
    const count = r.count || 1;
    const odPer = od.get(model)?.price;
    offers.push(makeOffer({
      provider: 'beam', instance: r.count ? `${r.name} ×${r.count}` : r.name, gpu_model: model, gpu_count: count,
      vram_gb: r.vram ?? vram, region: 'Beam', price_type: 'spot', price_hr: r.price * count,
      ondemand_hr: odPer && odPer > r.price ? odPer * count : null,
      note: '지금 재고 중 최저가(GPU 1개 기준 표시가) · vCPU·메모리 포함 · 언제든 회수될 수 있음', fetched_at: fetchedAt,
    }));
  }
  return { offers, stale };
}

const hasCapacity = (r) => Boolean(r.vram) || /\d+\s*GB/i.test(r.name);

// "A100" + 80 GB처럼 이름에 용량이 없으면 VRAM 칸을 붙여 정규화합니다.
function gpuLabel(r) {
  return r.vram && !/\d+\s*GB/i.test(r.name) ? `${r.name} ${r.vram}GB` : r.name;
}

export async function collect() {
  const res = await fetch(BEAM_PRICING_URL, { headers: { accept: 'text/markdown, text/plain;q=0.9, */*;q=0.1' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const { offers } = beamOffersFromMarkdown(await res.text(), new Date().toISOString());
  return { offers, errors: [] };
}
