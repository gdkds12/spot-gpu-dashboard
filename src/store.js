// 시간별 요약(수집기에서 계산)과 D1 저장(Worker에서 실행)

export function providerOf(job) {
  return job.split(':')[0];
}

export function hourKey(d = new Date()) {
  return d.toISOString().slice(0, 13) + ':00Z';
}

/** offer 목록 → GPU 모델·가격 종류별 최저가/중앙값 (GPU를 나눠 쓰는 VM은 제외) */
export function summarize(offers) {
  const groups = new Map();
  for (const o of offers) {
    if (!(o.gpu_count >= 1) || !(o.price_per_gpu_hr > 0)) continue;
    const key = `${o.gpu_model}|${o.price_type}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(o.price_per_gpu_hr);
  }
  const out = [];
  for (const [key, prices] of groups) {
    const [gpu_model, price_type] = key.split('|');
    prices.sort((a, b) => a - b);
    const mid = prices.length >> 1;
    const median = prices.length % 2 ? prices[mid] : (prices[mid - 1] + prices[mid]) / 2;
    out.push({ gpu_model, price_type, min: prices[0], median: Math.round(median * 10000) / 10000, offers: prices.length });
  }
  return out;
}

const MAX_SUMMARY_ROWS = 400;

/**
 * 수집 결과 하나를 저장합니다. offersJson은 문자열 그대로 받습니다.
 * status가 error면 이전 가격은 그대로 두고 상태만 바꿉니다.
 */
export async function saveIngest(db, meta, offersJson, now = new Date()) {
  const iso = now.toISOString();
  const job = meta.job;
  const provider = providerOf(job);
  const message = meta.message ? String(meta.message).slice(0, 1000) : null;
  if (meta.status === 'error') {
    await db.prepare(`INSERT INTO snapshots (job, provider, checked_at, status, message) VALUES (?1, ?2, ?3, 'error', ?4)
                      ON CONFLICT(job) DO UPDATE SET checked_at=?3, status='error', message=?4`)
      .bind(job, provider, iso, message).run();
    return;
  }
  const count = Number(meta.offer_count) || 0;
  const stmts = [
    db.prepare(`INSERT INTO snapshots (job, provider, fetched_at, checked_at, status, message, offer_count, data)
                VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
                ON CONFLICT(job) DO UPDATE SET provider=?2, fetched_at=?3, checked_at=?4, status=?5, message=?6, offer_count=?7, data=?8`)
      .bind(job, provider, meta.status === 'skipped' ? null : iso, iso, meta.status, message, count, offersJson),
  ];
  const hour = hourKey(now);
  for (const s of (meta.summary || []).slice(0, MAX_SUMMARY_ROWS)) {
    if (!s || typeof s.gpu_model !== 'string' || !(s.min > 0)) continue;
    stmts.push(db.prepare(`INSERT OR REPLACE INTO price_history (hour, job, provider, gpu_model, price_type, min_gpu_hr, median_gpu_hr, offers)
                           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`)
      .bind(hour, job, provider, s.gpu_model.slice(0, 60), s.price_type === 'ondemand' ? 'ondemand' : 'spot', Number(s.min), Number(s.median) || null, Number(s.offers) || 0));
  }
  await db.batch(stmts); // batch 하나는 D1 쿼리 1회로 계산됩니다
}

export async function pruneHistory(db, days) {
  const cutoff = hourKey(new Date(Date.now() - days * 86400_000));
  await db.prepare('DELETE FROM price_history WHERE hour < ?1').bind(cutoff).run();
}
