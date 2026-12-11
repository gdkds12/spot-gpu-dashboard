// 모든 클라우드가 공유하는 가격 레코드 형식.
//
// provider        클라우드 이름 (aws, azure, gcp, oracle, vast, verda, runpod)
// instance        인스턴스/상품 이름
// gpu_model       정규화한 GPU 모델명 (예: "H100", "RTX 4090")
// gpu_count       GPU 수 (GPU를 나눠 쓰는 VM은 1보다 작을 수 있음)
// vram_gb         GPU 1개당 VRAM(GB)
// region          리전/위치
// price_type      'spot'(중단될 수 있는 저가 용량) 또는 'ondemand'(비교용)
// price_hr        시간당 가격(USD, 상품 전체)
// price_per_gpu_hr  GPU 1개·1시간 가격(USD)
// ondemand_hr     같은 상품의 온디맨드 시간당 가격(알 수 있을 때)
// savings_pct     온디맨드 대비 할인율(%)
// interruption    중단 빈도 표시(AWS만)
// scope           'vm'(VM 전체 가격) 또는 'gpu'(GPU 가격만, CPU·메모리 별도)
// note            참고 문구
// fetched_at      수집 시각(ISO)

export function makeOffer(o) {
  const count = o.gpu_count || 1;
  const price = Number(o.price_hr);
  const od = o.ondemand_hr != null ? Number(o.ondemand_hr) : null;
  let savings = o.savings_pct ?? null;
  if (savings == null && od && price && od > price) savings = Math.round((1 - price / od) * 100);
  return {
    provider: o.provider,
    instance: o.instance ?? null,
    gpu_model: o.gpu_model,
    gpu_count: count,
    vram_gb: o.vram_gb ?? null,
    region: o.region ?? null,
    price_type: o.price_type || 'spot',
    price_hr: round4(price),
    price_per_gpu_hr: round4(price / count),
    ondemand_hr: od != null ? round4(od) : null,
    savings_pct: savings,
    interruption: o.interruption ?? null,
    scope: o.scope || 'vm',
    note: o.note ?? null,
    fetched_at: o.fetched_at,
  };
}

export function missingKey(names) {
  return { skipped: true, offers: [], errors: [], message: `API 키가 설정되지 않아 건너뜀 (${names})` };
}

function round4(x) {
  return Number.isFinite(x) ? Math.round(x * 10000) / 10000 : null;
}
