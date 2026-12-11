// 스팟 GPU 가격 대시보드 화면. 외부 라이브러리 없이 동작합니다.
(() => {
  const PROVIDERS = [
    // 색은 클라우드마다 고정(필터로 개수가 바뀌어도 색이 바뀌지 않음)
    // 기본으로 켜진 곳끼리는 색이 겹치지 않게 했고, 기본 꺼진 대형 클라우드는 색을 함께 씁니다.
    ['azure', 'Azure', '--s2'], ['oracle', 'Oracle', '--s4'], ['vast', 'Vast.ai', '--s5'], ['verda', 'Verda', '--s6'],
    ['runpod', 'Runpod', '--s7'], ['shadeform', 'Shadeform', '--s1'], ['hyperstack', 'Hyperstack', '--s3'],
    ['salad', 'SaladCloud', '--s8'], ['novita', 'Novita', '--s9'], ['beam', 'Beam', '--s10'],
    ['aws', 'AWS', '--s1'], ['gcp', 'Google Cloud', '--s3'], ['alibaba', 'Alibaba Cloud', '--s2'], ['tencent', 'Tencent Cloud', '--s4'],
  ];
  const NAME = Object.fromEntries(PROVIDERS.map(([k, n]) => [k, n]));
  const COLOR = Object.fromEntries(PROVIDERS.map(([k, , c]) => [k, `var(${c})`]));
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const usd = (x, d = 3) => (x == null || !Number.isFinite(x) ? '–' : `$${x < 0.1 ? x.toFixed(4) : x.toFixed(d)}`);
  const ago = (iso) => {
    if (!iso) return '–';
    const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
    if (m < 1) return '방금';
    if (m < 60) return `${m}분 전`;
    if (m < 48 * 60) return `${Math.round(m / 60)}시간 전`;
    return `${Math.round(m / 1440)}일 전`;
  };

  const state = { data: null, sort: 'price_per_gpu_hr', desc: false, limit: 200, providers: new Set(PROVIDERS.map((p) => p[0])) };
  const demo = window.DEMO_DATA || null;

  // ---------- 데이터 ----------
  async function load() {
    if (demo) return demo.offers;
    const r = await fetch('/api/offers');
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.json();
  }
  async function loadHistory(gpu, days) {
    if (demo) return demo.history(gpu, days);
    const r = await fetch(`/api/history?gpu=${encodeURIComponent(gpu)}&days=${days}&type=spot`);
    return r.ok ? r.json() : { points: [] };
  }

  function filtered(ignoreGpu = false) {
    const gpu = $('f-gpu').value;
    const vram = Number($('f-vram').value);
    const type = $('f-type').value;
    const q = $('f-region').value.trim().toLowerCase();
    const frac = $('f-frac').checked;
    return state.data.offers.filter((o) => state.providers.has(o.provider)
      && (ignoreGpu || !gpu || o.gpu_model === gpu)
      && (!vram || (o.vram_gb ?? 0) >= vram)
      && (type === 'all' || o.price_type === 'spot')
      && (frac || o.gpu_count >= 1)
      && (!q || `${o.region} ${o.instance}`.toLowerCase().includes(q)));
  }

  // ---------- 상단 ----------
  function renderHeader() {
    const jobs = state.data.jobs || [];
    const latest = jobs.map((j) => j.fetched_at).filter(Boolean).sort().pop();
    $('updated').textContent = `${demo ? '예시 데이터 · ' : ''}마지막 수집 ${ago(latest)} · 매시간 갱신 · 상품 ${state.data.offers.length.toLocaleString()}개`;
    const label = { ok: '정상', error: '실패', skipped: '건너뜀' };
    $('jobs').innerHTML = jobs.map((j) => {
      const title = `${j.job}: ${label[j.status] || j.status}${j.message ? ` — ${j.message}` : ''}${j.fetched_at ? ` (성공 ${ago(j.fetched_at)})` : ''}`;
      return `<span class="pill ${esc(j.status)}" title="${esc(title)}"><span class="dot"></span>${esc(j.job.replace('azure:', 'Azure '))} ${j.status === 'ok' ? j.offer_count : label[j.status] || ''}</span>`;
    }).join('');
  }

  function renderFilters() {
    const models = [...new Set(state.data.offers.map((o) => o.gpu_model))].sort();
    const cur = $('f-gpu').value;
    $('f-gpu').innerHTML = '<option value="">전체</option>' + models.map((m) => `<option ${m === cur ? 'selected' : ''}>${esc(m)}</option>`).join('');
    const present = new Set(state.data.offers.map((o) => o.provider));
    $('f-providers').innerHTML = PROVIDERS.filter(([k]) => present.has(k)).map(([k, n]) =>
      `<span class="chip" role="button" tabindex="0" data-p="${k}" aria-pressed="${state.providers.has(k)}"><span class="sw" style="background:${COLOR[k]}"></span>${n}</span>`).join('');
    const spotModels = [...new Set(state.data.offers.filter((o) => o.price_type === 'spot').map((o) => o.gpu_model))].sort();
    const hcur = $('h-gpu').value || (spotModels.includes('H100') ? 'H100' : spotModels[0]);
    $('h-gpu').innerHTML = spotModels.map((m) => `<option ${m === hcur ? 'selected' : ''}>${esc(m)}</option>`).join('');
  }

  // ---------- GPU × 클라우드 최저가 표 ----------
  function renderMatrix() {
    const rows = filtered(true);
    const provs = PROVIDERS.map((p) => p[0]).filter((k) => state.providers.has(k) && rows.some((o) => o.provider === k));
    const best = new Map();
    for (const o of rows) {
      const k = `${o.gpu_model}|${o.provider}`;
      if (!best.has(k) || best.get(k).price_per_gpu_hr > o.price_per_gpu_hr) best.set(k, o);
    }
    const models = [...new Set(rows.map((o) => o.gpu_model))];
    const minOf = (m) => Math.min(...provs.map((p) => best.get(`${m}|${p}`)?.price_per_gpu_hr ?? Infinity));
    models.sort((a, b) => minOf(a) - minOf(b));
    const sel = $('f-gpu').value;
    $('matrix').innerHTML = `<thead><tr><th>GPU</th><th class="num">VRAM</th>${provs.map((p) => `<th class="num"><span class="prov"><span class="sw" style="background:${COLOR[p]}"></span>${NAME[p]}</span></th>`).join('')}</tr></thead><tbody>${
      models.map((m) => {
        const lo = minOf(m);
        const vram = rows.find((o) => o.gpu_model === m && o.vram_gb)?.vram_gb;
        return `<tr${m === sel ? ' style="background:var(--surface-2)"' : ''}><td><b>${esc(m)}</b></td><td class="num muted">${vram ? `${vram}GB` : '–'}</td>${provs.map((p) => {
          const o = best.get(`${m}|${p}`);
          if (!o) return '<td class="empty">·</td>';
          const tag = o.price_type === 'ondemand' ? '<span class="tag">온디맨드</span>' : (o.scope === 'gpu' ? '<span class="tag">GPU만</span>' : '');
          return `<td class="cell num${o.price_per_gpu_hr === lo ? ' best' : ''}" data-gpu="${esc(m)}" data-p="${p}" data-tip="${esc(`${NAME[p]} · ${o.instance}\n${o.region}\nGPU당 ${usd(o.price_per_gpu_hr)}/시간 · 전체 ${usd(o.price_hr)}/시간${o.savings_pct != null ? `\n온디맨드 대비 ${o.savings_pct}% 저렴` : ''}${o.note ? `\n${o.note}` : ''}`)}">${usd(o.price_per_gpu_hr)}${tag}</td>`;
        }).join('')}</tr>`;
      }).join('')}</tbody>`;
  }

  // ---------- 전체 상품 표 ----------
  const COLS = [
    ['provider', '클라우드'], ['gpu_model', 'GPU'], ['gpu_count', '수량', 1], ['vram_gb', 'VRAM', 1], ['instance', '상품'],
    ['region', '리전·위치'], ['price_per_gpu_hr', 'GPU당/시간', 1], ['price_hr', '전체/시간', 1], ['ondemand_hr', '온디맨드/시간', 1],
    ['savings_pct', '할인율', 1], ['interruption', '중단 빈도'], ['note', '참고'],
  ];
  function renderOffers() {
    const rows = filtered();
    const k = state.sort;
    const dir = state.desc ? -1 : 1;
    rows.sort((a, b) => {
      const x = a[k], y = b[k];
      if (x == null && y == null) return 0;
      if (x == null) return 1;
      if (y == null) return -1;
      return (typeof x === 'number' ? x - y : String(x).localeCompare(String(y))) * dir;
    });
    $('count').textContent = `${rows.length.toLocaleString()}개`;
    const shown = rows.slice(0, state.limit);
    $('offers').innerHTML = `<thead><tr>${COLS.map(([key, label, num]) =>
      `<th data-k="${key}" class="${num ? 'num' : ''}${key === k ? ` sorted${state.desc ? ' desc' : ''}` : ''}">${label}</th>`).join('')}</tr></thead><tbody>${
      shown.map((o) => `<tr>
        <td><span class="prov"><span class="sw" style="background:${COLOR[o.provider]}"></span>${NAME[o.provider] || esc(o.provider)}</span></td>
        <td><b>${esc(o.gpu_model)}</b>${o.price_type === 'ondemand' ? '<span class="tag">온디맨드</span>' : ''}${o.scope === 'gpu' ? '<span class="tag">GPU만</span>' : ''}</td>
        <td class="num">${o.gpu_count < 1 ? o.gpu_count.toFixed(2) : o.gpu_count}</td>
        <td class="num">${o.vram_gb ? `${o.vram_gb}GB` : '–'}</td>
        <td>${esc(o.instance)}</td><td>${esc(o.region)}</td>
        <td class="num"><b>${usd(o.price_per_gpu_hr)}</b></td>
        <td class="num">${usd(o.price_hr)}</td>
        <td class="num muted">${usd(o.ondemand_hr)}</td>
        <td class="num">${o.savings_pct != null ? `${o.savings_pct}%` : '–'}</td>
        <td>${esc(o.interruption ?? '–')}</td>
        <td class="muted">${esc(o.note ?? '')}</td></tr>`).join('')}</tbody>`;
    $('more').hidden = rows.length <= state.limit;
  }

  // ---------- 추이 차트 (SVG, 축 하나, 2px 선) ----------
  async function renderChart() {
    const gpu = $('h-gpu').value;
    const days = Number($('h-days').value);
    const box = $('chart');
    if (!gpu) { box.innerHTML = '<div class="empty">스팟 가격이 있는 GPU가 아직 없습니다</div>'; $('legend').innerHTML = ''; return; }
    const { points = [] } = await loadHistory(gpu, days);
    const series = new Map();
    for (const p of points) {
      if (!state.providers.has(p.provider)) continue;
      if (!series.has(p.provider)) series.set(p.provider, []);
      series.get(p.provider).push({ t: Date.parse(p.hour), v: p.min_gpu_hr });
    }
    if (!series.size) { box.innerHTML = `<div class="empty">${esc(gpu)} 기록이 아직 없습니다. 매시간 한 점씩 쌓입니다.</div>`; $('legend').innerHTML = ''; return; }
    const all = [...series.values()].flat();
    const W = box.clientWidth || 800, H = box.clientHeight || 300, L = 56, R = 90, T = 12, B = 28;
    const t0 = Math.min(...all.map((d) => d.t)), t1 = Math.max(...all.map((d) => d.t), t0 + 3600e3);
    const vmax = niceMax(Math.max(...all.map((d) => d.v)));
    const x = (t) => L + ((t - t0) / (t1 - t0)) * (W - L - R);
    const y = (v) => T + (1 - v / vmax) * (H - T - B);
    const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * vmax);
    const xt = [0, 0.5, 1].map((f) => t0 + f * (t1 - t0));
    const fmtT = (t) => { const d = new Date(t); return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}시`; };
    const order = PROVIDERS.map((p) => p[0]).filter((k) => series.has(k));
    // 오른쪽 끝 이름표: 겹치지 않게 아래로 밀기
    const ends = order.map((k) => { const s = series.get(k); return { k, y: y(s[s.length - 1].v) }; }).sort((a, b) => a.y - b.y);
    for (let i = 1; i < ends.length; i++) if (ends[i].y - ends[i - 1].y < 14) ends[i].y = ends[i - 1].y + 14;
    box.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(gpu)} 시간별 최저 스팟 가격">
      ${ticks.map((v) => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="var(--grid)"/><text x="${L - 8}" y="${y(v) + 4}" text-anchor="end" font-size="11" fill="var(--text-secondary)">$${v.toFixed(v < 1 ? 2 : 1)}</text>`).join('')}
      ${xt.map((t, i) => `<text x="${x(t)}" y="${H - 8}" text-anchor="${['start', 'middle', 'end'][i]}" font-size="11" fill="var(--text-secondary)">${fmtT(t)}</text>`).join('')}
      ${order.map((k) => { const s = series.get(k); return `<path d="${s.map((d, i) => `${i ? 'L' : 'M'}${x(d.t).toFixed(1)},${y(d.v).toFixed(1)}`).join('')}" fill="none" stroke="${COLOR[k]}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>${s.length === 1 ? `<circle cx="${x(s[0].t)}" cy="${y(s[0].v)}" r="4" fill="${COLOR[k]}" stroke="var(--surface-1)" stroke-width="2"/>` : ''}`; }).join('')}
      ${order.length <= 4 ? ends.map((e) => `<text x="${W - R + 8}" y="${e.y + 4}" font-size="11" fill="var(--text-primary)">${NAME[e.k]}</text>`).join('') : ''}
      <line id="xh" y1="${T}" y2="${H - B}" stroke="var(--text-secondary)" stroke-dasharray="3 3" visibility="hidden"/>
      <g id="dots"></g>
      <rect x="${L}" y="${T}" width="${W - L - R}" height="${H - T - B}" fill="transparent" id="hit"/>
    </svg>`;
    $('legend').innerHTML = series.size >= 2 ? order.map((k) => `<span><i style="background:${COLOR[k]}"></i>${NAME[k]}</span>`).join('') : '';
    // 십자선 + 툴팁
    const svg = box.querySelector('svg');
    const hit = box.querySelector('#hit');
    hit.addEventListener('mousemove', (ev) => {
      const pt = svg.createSVGPoint(); pt.x = ev.clientX; pt.y = ev.clientY;
      const p = pt.matrixTransform(svg.getScreenCTM().inverse());
      const t = t0 + ((p.x - L) / (W - L - R)) * (t1 - t0);
      const rows = order.map((k) => {
        const s = series.get(k);
        let best = s[0];
        for (const d of s) if (Math.abs(d.t - t) < Math.abs(best.t - t)) best = d;
        return { k, d: best };
      });
      const tt = rows[0].d.t;
      const xh = box.querySelector('#xh');
      xh.setAttribute('x1', x(tt)); xh.setAttribute('x2', x(tt)); xh.setAttribute('visibility', 'visible');
      box.querySelector('#dots').innerHTML = rows.map(({ k, d }) => `<circle cx="${x(d.t)}" cy="${y(d.v)}" r="4" fill="${COLOR[k]}" stroke="var(--surface-1)" stroke-width="2"/>`).join('');
      showTip(ev, `<div>${fmtT(tt)} · ${esc(gpu)}</div>${rows.sort((a, b) => a.d.v - b.d.v).map(({ k, d }) => `<div class="row"><span><i style="background:${COLOR[k]}"></i> ${NAME[k]}</span><b>${usd(d.v)}</b></div>`).join('')}`);
    });
    hit.addEventListener('mouseleave', () => { hideTip(); box.querySelector('#xh').setAttribute('visibility', 'hidden'); box.querySelector('#dots').innerHTML = ''; });
  }
  function niceMax(v) {
    if (!(v > 0)) return 1;
    const p = 10 ** Math.floor(Math.log10(v));
    for (const m of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= v * 1.05) return m * p;
    return 10 * p;
  }

  // ---------- 툴팁 ----------
  const tip = $('tip');
  function showTip(ev, html) {
    tip.innerHTML = html; tip.hidden = false;
    const r = tip.getBoundingClientRect();
    let left = ev.clientX + 14, top = ev.clientY + 14;
    if (left + r.width > innerWidth - 8) left = ev.clientX - r.width - 14;
    if (top + r.height > innerHeight - 8) top = ev.clientY - r.height - 14;
    tip.style.left = `${left}px`; tip.style.top = `${top}px`;
  }
  function hideTip() { tip.hidden = true; }
  document.addEventListener('mouseover', (ev) => {
    const el = ev.target.closest('[data-tip]');
    if (el) showTip(ev, esc(el.dataset.tip).replace(/\n/g, '<br>'));
  });
  document.addEventListener('mouseout', (ev) => { if (ev.target.closest('[data-tip]')) hideTip(); });

  // ---------- 이벤트 ----------
  function renderAll() { renderMatrix(); renderOffers(); }
  ['f-gpu', 'f-vram', 'f-type', 'f-frac'].forEach((id) => $(id).addEventListener('change', () => { state.limit = 200; renderAll(); }));
  $('f-region').addEventListener('input', () => { state.limit = 200; renderAll(); });
  $('h-gpu').addEventListener('change', renderChart);
  $('h-days').addEventListener('change', renderChart);
  $('more').addEventListener('click', () => { state.limit += 300; renderOffers(); });
  $('f-providers').addEventListener('click', (ev) => {
    const c = ev.target.closest('.chip'); if (!c) return;
    const k = c.dataset.p;
    state.providers.has(k) ? state.providers.delete(k) : state.providers.add(k);
    c.setAttribute('aria-pressed', state.providers.has(k));
    renderAll(); renderChart();
  });
  $('f-providers').addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); ev.target.click(); } });
  $('offers').addEventListener('click', (ev) => {
    const th = ev.target.closest('th'); if (!th) return;
    const k = th.dataset.k;
    state.desc = state.sort === k ? !state.desc : false;
    state.sort = k; renderOffers();
  });
  $('matrix').addEventListener('click', (ev) => {
    const td = ev.target.closest('td.cell'); if (!td) return;
    $('f-gpu').value = td.dataset.gpu;
    state.providers = new Set([td.dataset.p]);
    renderFilters(); renderAll();
    $('h-gpu').value = td.dataset.gpu; renderChart();
    $('offers').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  let rt; addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(renderChart, 200); });

  load().then((data) => {
    state.data = data;
    renderHeader(); renderFilters(); renderAll(); renderChart();
  }).catch((e) => { $('updated').textContent = `데이터를 불러오지 못했습니다: ${e.message}`; });
})();
