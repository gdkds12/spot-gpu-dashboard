-- 수집 작업별 최신 결과(가격 목록을 JSON 하나로 저장해 쓰기 횟수를 줄임)
CREATE TABLE IF NOT EXISTS snapshots (
  job TEXT PRIMARY KEY,          -- 예: aws, azure:NC, gcp
  provider TEXT NOT NULL,
  fetched_at TEXT,               -- 마지막으로 성공한 수집 시각
  checked_at TEXT,               -- 마지막으로 시도한 시각
  status TEXT NOT NULL,          -- ok | error | skipped
  message TEXT,
  offer_count INTEGER DEFAULT 0,
  data TEXT NOT NULL DEFAULT '[]'
);

-- 시간별 GPU 모델 최저가 기록(추이 차트용)
CREATE TABLE IF NOT EXISTS price_history (
  hour TEXT NOT NULL,            -- 2026-12-11T10:00Z
  job TEXT NOT NULL,
  provider TEXT NOT NULL,
  gpu_model TEXT NOT NULL,
  price_type TEXT NOT NULL,      -- spot | ondemand
  min_gpu_hr REAL NOT NULL,      -- GPU 1개·1시간 최저가(USD)
  median_gpu_hr REAL,
  offers INTEGER NOT NULL,
  PRIMARY KEY (hour, job, gpu_model, price_type)
);
CREATE INDEX IF NOT EXISTS idx_history_gpu_hour ON price_history (gpu_model, hour);
