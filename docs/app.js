(() => {
  'use strict';

  const CANTON_NAMES = {
    CH: 'Federal (Bund / Confédération)',
    AG: 'Aargau', AI: 'Appenzell Innerrhoden', AR: 'Appenzell Ausserrhoden',
    BE: 'Bern / Berne', BL: 'Basel-Landschaft', BS: 'Basel-Stadt',
    FR: 'Fribourg / Freiburg', GE: 'Genève', GL: 'Glarus',
    GR: 'Graubünden / Grigioni', JU: 'Jura', LU: 'Luzern',
    NE: 'Neuchâtel', NW: 'Nidwalden', OW: 'Obwalden',
    SG: 'St. Gallen', SH: 'Schaffhausen', SO: 'Solothurn',
    SZ: 'Schwyz', TG: 'Thurgau', TI: 'Ticino',
    UR: 'Uri', VD: 'Vaud', VS: 'Valais / Wallis',
    ZG: 'Zug', ZH: 'Zürich',
  };

  const DOMAINS = () => tr().domains;
  const TYPES = () => tr().types;

  const NATIVE_META = {
    de: { label: 'WSTF 1', higherIsHarder: true, fmt: v => v.toFixed(1) },
    fr: { label: 'Kandel–Moles', higherIsHarder: false, fmt: v => v.toFixed(1) },
    it: { label: 'Gulpease', higherIsHarder: false, fmt: v => v.toFixed(1) },
  };

  const I18N = window.SLR_I18N || {};
  const savedUi = localStorage.getItem('slr-ui-lang');
  const navLang = (navigator.language || 'en').slice(0, 2).toLowerCase();
  let uiLang = I18N[savedUi] ? savedUi : (I18N[navLang] ? navLang : 'en');
  const tr = () => I18N[uiLang] || I18N.en;
  let META_CACHE = null;   // Column indices: ['j','sr','l','t','a','y','d','k','u','w','s','asl','lw','lix','nat','nat2','cpk','r','z','rw','cu']
  const C = { j:0, sr:1, l:2, t:3, a:4, y:5, d:6, k:7, u:8, w:9, s:10, asl:11, lw:12, lix:13, nat:14, nat2:15, cpk:16, r:17, z:18, rw:19, cu:20 };

  let ROWS = [];
  let SEARCH_INDEX = [];
  let SVG_DATA = null;

  const state = {
    canton: 'all',
    lang: 'all',
    domain: 'all',
    type: 'all',
    metric: 'lix',
    bin: 5,
    from: 1950,
    extMode: 'hard',
    sortKey: 'lix',
    sortDir: -1,
  };

  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  const norm = s => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ß/g, 'ss');

  // Theme (default to dark if OS prefers dark, always set explicit attribute so map ramp matches)
  const savedTheme = localStorage.getItem('slr-theme');
  const initialTheme = savedTheme || (window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  document.documentElement.setAttribute('data-theme', initialTheme);
  $('theme-toggle').addEventListener('click', () => {
    const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem('slr-theme', next);
    render();
  });

  // Tooltip helpers
  const tip = $('tooltip');
  function showTip(ev, html) {
    tip.innerHTML = html;
    tip.style.display = 'block';
    moveTip(ev);
  }
  function moveTip(ev) {
    const pad = 14;
    let x = ev.clientX + pad, y = ev.clientY + pad;
    const r = tip.getBoundingClientRect();
    if (x + r.width > window.innerWidth - 10) x = ev.clientX - r.width - pad;
    if (y + r.height > window.innerHeight - 10) y = ev.clientY - r.height - pad;
    tip.style.left = x + 'px';
    tip.style.top = y + 'px';
  }
  function hideTip() { tip.style.display = 'none'; }

  // Math helpers
  function mean(arr) { return arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null; }
  function quantile(sorted, q) {
    if (!sorted.length) return null;
    const pos = (sorted.length - 1) * q;
    const lo = Math.floor(pos), hi = Math.ceil(pos);
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
  }

  function effectiveMetric() {
    if (state.metric === 'nat' && state.lang === 'all') {
      return { key: 'lix', col: C.lix, label: 'LIX', higherIsHarder: true, fallback: true };
    }
    if (state.metric === 'nat') {
      const m = NATIVE_META[state.lang];
      return { key: 'nat', col: C.nat, label: `${m.label} (${state.lang.toUpperCase()})`, higherIsHarder: m.higherIsHarder, fallback: false };
    }
    if (state.metric === 'r') return { key: 'r', col: C.r, label: 'Rare words (%)', higherIsHarder: true, fallback: false };
    if (state.metric === 'z') return { key: 'z', col: C.z, label: 'Mean Zipf', higherIsHarder: false, fallback: false };
    if (state.metric === 'cu') return { key: 'cu', col: C.cu, label: 'Content units/sent', higherIsHarder: true, fallback: false };
    if (state.metric === 'asl') return { key: 'asl', col: C.asl, label: 'ASL (words/sent)', higherIsHarder: true, fallback: false };
    if (state.metric === 'lw') return { key: 'lw', col: C.lw, label: 'Long words (%)', higherIsHarder: true, fallback: false };
    if (state.metric === 'cpk') return { key: 'cpk', col: C.cpk, label: 'Cond./1k words', higherIsHarder: true, fallback: false };
    return { key: 'lix', col: C.lix, label: 'LIX', higherIsHarder: true, fallback: false };
  }

  function lixBand(lix) {
    const t = tr();
    if (lix < 40) return { cls: 'band-easy', txt: t.bandEasy };
    if (lix < 50) return { cls: 'band-med', txt: t.bandMed };
    if (lix < 60) return { cls: 'band-hard', txt: t.bandHard };
    return { cls: 'band-vhard', txt: t.bandVhard };
  }

  function nativeLabel(row) {
    const l = row[C.l], v = row[C.nat];
    if (v == null) return '—';
    if (l === 'de') return `WSTF ${v.toFixed(1)}`;
    if (l === 'fr') return `KM ${v.toFixed(1)}`;
    if (l === 'it') return `Gulp ${v.toFixed(1)}`;
    return v.toFixed(1);
  }

  // Smooth green -> amber -> red ramp (t in [0,1], where 0 = easy, 1 = hard)
  // Green (easier) -> amber -> orange -> red (harder)
  function difficultyRgb(t) {
    const clamped = Math.max(0, Math.min(1, t));
    const dark = document.documentElement.getAttribute('data-theme') === 'dark';
    const stops = dark
      ? [[22, 101, 52], [161, 98, 7], [194, 65, 12], [185, 28, 44]]
      : [[74, 189, 120], [244, 203, 96], [236, 124, 62], [190, 28, 46]];
    const seg = clamped * (stops.length - 1);
    const i = Math.min(stops.length - 2, Math.floor(seg));
    const f = seg - i;
    return stops[i].map((c, k) => Math.round(c + (stops[i + 1][k] - c) * f));
  }
  function difficultyColor(t) {
    const [r, g, b] = difficultyRgb(t);
    return `rgb(${r},${g},${b})`;
  }

  function applyUiLang() {
    const t = tr();
    document.documentElement.lang = uiLang;
    document.title = t.pageTitle;
    for (const el of document.querySelectorAll('[data-i18n]')) {
      const k = el.getAttribute('data-i18n');
      if (typeof t[k] === 'string') el.textContent = t[k];
    }
    const si = $('search-input');
    if (si) si.placeholder = t.searchPlaceholder;
    if ($('hist-note')) $('hist-note').innerHTML = t.histNote;
    if ($('m1-body')) $('m1-body').innerHTML = t.m1Body;
    if ($('m2-body')) $('m2-body').innerHTML = t.m2Body;
    if ($('m3-body')) $('m3-body').innerHTML = t.m3Body(META_CACHE?.built_at || '—');
    for (const b of document.querySelectorAll('#lang-switch button')) {
      b.classList.toggle('active', b.getAttribute('data-ui') === uiLang);
    }
    if (META_CACHE) {
      populateSelects(META_CACHE);
      $('f-canton').value = state.canton;
      $('f-domain').value = state.domain;
      $('f-type').value = state.type;
    }
  }

  function populateSelects(meta) {
    const t = tr();
    const fc = $('f-canton');
    fc.innerHTML = `<option value="all">${esc(t.allJurisdictions)}</option>` +
      Object.keys(CANTON_NAMES)
        .filter(k => meta.by_jurisdiction[k])
        .map(k => `<option value="${k}">${k === 'CH' ? `CH · ${esc(t.federal)}` : `${k} · ${CANTON_NAMES[k]}`} (${meta.by_jurisdiction[k].toLocaleString()})</option>`)
        .join('');

    const fd = $('f-domain');
    fd.innerHTML = `<option value="all">${esc(t.allDomains)}</option>` +
      Object.entries(DOMAINS()).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('');

    const ft = $('f-type');
    ft.innerHTML = `<option value="all">${esc(t.allTypes)}</option>` +
      Object.entries(TYPES()).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('');
  }

  function getFiltered(ignoreCanton = false) {
    const out = [];
    for (let i = 0; i < ROWS.length; i++) {
      const r = ROWS[i];
      if (!ignoreCanton && state.canton !== 'all' && r[C.j] !== state.canton) continue;
      if (state.lang !== 'all' && r[C.l] !== state.lang) continue;
      if (state.domain !== 'all' && String(r[C.d]) !== state.domain) continue;
      if (state.type !== 'all' && r[C.k] !== state.type) continue;
      out.push(r);
    }
    return out;
  }

  // ---- Render KPIs ----
  function renderKpis(allRows, validRows, met) {
    const vals = validRows.map(r => r[met.col]).filter(v => v != null).sort((a, b) => a - b);
    const avg = mean(vals);
    const med = quantile(vals, 0.5);
    const avgAsl = mean(validRows.map(r => r[C.asl]));
    const avgLw = mean(validRows.map(r => r[C.lw]));
    const avgLix = mean(validRows.map(r => r[C.lix]));

    const t = tr();
    let bandTxt = '—';
    if (avgLix != null) bandTxt = lixBand(avgLix).txt;

    // Find easiest & hardest canton (or p10-p90 if single canton)
    let kpi4Label = t.kpiRange, kpi4Val = '—', kpi4Sub = '';
    if (state.canton === 'all') {
      const byC = new Map();
      for (const r of validRows) {
        if (r[C.j] === 'CH' || r[met.col] == null) continue;
        if (!byC.has(r[C.j])) byC.set(r[C.j], []);
        byC.get(r[C.j]).push(r[met.col]);
      }
      const stats = [...byC.entries()].filter(([, a]) => a.length >= 10).map(([j, a]) => ({ j, v: mean(a) }));
      if (stats.length >= 2) {
        stats.sort((a, b) => met.higherIsHarder ? a.v - b.v : b.v - a.v);
        const easy = stats[0], hard = stats[stats.length - 1];
        kpi4Label = t.kpiEasyHard;
        kpi4Val = `${easy.j} · ${hard.j}`;
        kpi4Sub = `${easy.j} ${easy.v.toFixed(1)} vs. ${hard.j} ${hard.v.toFixed(1)} (${met.label})`;
      }
    } else if (vals.length >= 5) {
      kpi4Val = `${quantile(vals, 0.1).toFixed(1)} – ${quantile(vals, 0.9).toFixed(1)}`;
      kpi4Sub = t.kpiRangeSub(met.label);
    }

    $('kpi-grid').innerHTML = `
      <div class="card">
        <div class="kpi-label">${esc(t.kpiActs)}</div>
        <div class="kpi-val">${validRows.length.toLocaleString()}</div>
        <div class="kpi-sub">${esc(t.kpiActsSub(allRows.length))}</div>
      </div>
      <div class="card">
        <div class="kpi-label">${esc(t.kpiMean(met.label))}</div>
        <div class="kpi-val">${avg != null ? avg.toFixed(1) : '—'}</div>
        <div class="kpi-sub">${esc(med != null ? t.kpiMedian(med.toFixed(1), bandTxt) : '—')}</div>
      </div>
      <div class="card">
        <div class="kpi-label">${esc(t.kpiAsl)}</div>
        <div class="kpi-val">${avgAsl != null ? avgAsl.toFixed(1) : '—'}</div>
        <div class="kpi-sub">${esc(avgLw != null ? t.kpiLwSub(avgLw.toFixed(1)) : '—')}</div>
      </div>
      <div class="card">
        <div class="kpi-label">${esc(kpi4Label)}</div>
        <div class="kpi-val">${esc(kpi4Val)}</div>
        <div class="kpi-sub">${esc(kpi4Sub)}</div>
      </div>
    `;
  }

  // ---- Render Map ----
  function renderMap(noCantonValid, met) {
    const byJ = new Map();
    for (const r of noCantonValid) {
      const v = r[met.col];
      if (v == null) continue;
      if (!byJ.has(r[C.j])) byJ.set(r[C.j], { vals: [], lix: [], asl: [], rare: [] });
      const b = byJ.get(r[C.j]);
      b.vals.push(v); b.lix.push(r[C.lix]); b.asl.push(r[C.asl]); if (r[C.r] != null) b.rare.push(r[C.r]);
    }
    const cantonStats = [];
    for (const [j, b] of byJ.entries()) {
      b.vals.sort((a, c) => a - c);
      b.mean = mean(b.vals);
      b.med = quantile(b.vals, 0.5);
      b.lixMean = mean(b.lix);
      b.aslMean = mean(b.asl);
      b.rareMean = mean(b.rare);
      if (j !== 'CH') cantonStats.push({ j, v: b.mean });
    }
    cantonStats.sort((a, b) => met.higherIsHarder ? a.v - b.v : b.v - a.v);
    const easyC = cantonStats[0];
    const hardC = cantonStats[cantonStats.length - 1];
    const minV = cantonStats.length ? Math.min(...cantonStats.map(x => x.v)) : 0;
    const maxV = cantonStats.length ? Math.max(...cantonStats.map(x => x.v)) : 1;
    const span = maxV - minV || 1;

    const svg = $('canton-map');
    if (!svg.childNodes.length && SVG_DATA) {
      const ns = 'http://www.w3.org/2000/svg';
      for (const [code, g] of Object.entries(SVG_DATA.cantons)) {
        const p = document.createElementNS(ns, 'path');
        p.setAttribute('d', g.d);
        p.setAttribute('data-c', code);
        p.addEventListener('click', () => {
          state.canton = state.canton === code ? 'all' : code;
          $('f-canton').value = state.canton;
          render();
        });
        svg.appendChild(p);
      }
      for (const [code, g] of Object.entries(SVG_DATA.cantons)) {
        const t = document.createElementNS(ns, 'text');
        t.setAttribute('x', g.x);
        t.setAttribute('y', g.y);
        t.setAttribute('data-tc', code);
        t.textContent = code;
        svg.appendChild(t);
      }
    }

    for (const p of svg.querySelectorAll('path')) {
      const code = p.getAttribute('data-c');
      const lbl = svg.querySelector(`text[data-tc="${code}"]`);
      const b = byJ.get(code);
      p.classList.toggle('active', state.canton === code);
      if (!b || !b.vals.length) {
        p.style.fill = 'var(--map-empty)';
        if (lbl) { lbl.style.fill = 'var(--text-muted)'; lbl.style.stroke = 'var(--surface)'; }
        p.onmouseenter = ev => showTip(ev, `<strong>${esc(CANTON_NAMES[code] || code)}</strong><br>${esc(tr().noMatchingActs)}`);
      } else {
        let t = (b.mean - minV) / span;
        if (!met.higherIsHarder) t = 1 - t;
        const [r, g, bl] = difficultyRgb(t);
        p.style.fill = `rgb(${r},${g},${bl})`;
        if (lbl) {
          const lum = (0.299 * r + 0.587 * g + 0.114 * bl) / 255;
          if (lum > 0.58) {
            lbl.style.fill = '#0f172a';
            lbl.style.stroke = 'rgba(255,255,255,0.88)';
          } else {
            lbl.style.fill = '#ffffff';
            lbl.style.stroke = 'rgba(9,13,20,0.92)';
          }
        }
        p.onmouseenter = ev => showTip(ev,
          `<strong>${code} · ${esc(CANTON_NAMES[code])}</strong><br>` +
          `<span class="tm">Mean ${esc(met.label)}: ${b.mean.toFixed(1)}</span><br>` +
          `<span class="tm">Median: ${b.med.toFixed(1)} · ASL: ${b.aslMean.toFixed(1)}</span><br>` +
          (b.rareMean != null ? `<span class="tm">${esc(tr().rareTip(b.rareMean.toFixed(1)))}</span><br>` : '') +
          `${esc(tr().actsUnit(b.vals.length))}`
        );
      }
      p.onmousemove = moveTip;
      p.onmouseleave = hideTip;
    }

    // Federal badge
    const fb = $('fed-badge');
    const ch = byJ.get('CH');
    const fedLbl = esc(tr().federal);
    fb.classList.toggle('active', state.canton === 'CH');
    fb.innerHTML = ch
      ? `<span class="pill ch">CH</span> <strong>${fedLbl}:</strong> <span style="font-family:var(--mono);font-weight:700;">${ch.mean.toFixed(1)}</span> <span style="color:var(--text-muted);">(${ch.vals.length.toLocaleString()})</span>`
      : `<span class="pill ch">CH</span> ${fedLbl}: —`;
    fb.onclick = () => {
      state.canton = state.canton === 'CH' ? 'all' : 'CH';
      $('f-canton').value = state.canton;
      render();
    };

    // Map metric subtitle
    const mmEl = $('map-metric-line');
    if (mmEl) mmEl.innerHTML = tr().mapMetricLine(esc(met.label));

    // 4-tick legend (matching swiss-law-audit)
    const ticksEl = $('leg-ticks');
    if (easyC && hardC) {
      const m1 = easyC.v + (hardC.v - easyC.v) * 0.33;
      const m2 = easyC.v + (hardC.v - easyC.v) * 0.66;
      ticksEl.innerHTML = `
        <span><strong>${easyC.v.toFixed(1)}</strong> (${easyC.j})</span>
        <span>~${m1.toFixed(1)}</span>
        <span>~${m2.toFixed(1)}</span>
        <span><strong>${hardC.v.toFixed(1)}</strong> (${hardC.j})</span>`;
    } else {
      ticksEl.innerHTML = '<span>—</span><span>—</span><span>—</span><span>—</span>';
    }

    // Status bar
    const stEl = $('map-status-text');
    const tMap = tr();
    if (state.canton === 'all') {
      stEl.innerHTML = tMap.mapStatusAll(cantonStats.length, esc(met.label));
    } else {
      const sb = byJ.get(state.canton);
      stEl.innerHTML = tMap.mapStatusOne(state.canton, esc(CANTON_NAMES[state.canton]), esc(met.label), sb ? sb.mean.toFixed(1) : null, sb ? sb.vals.length : 0) +
        ` <a href="#" id="map-clear-link">${esc(tMap.clearFilter)}</a>`;
      const cl = $('map-clear-link');
      if (cl) cl.onclick = ev => { ev.preventDefault(); state.canton = 'all'; $('f-canton').value = 'all'; render(); };
    }
  }

  // ---- Render Historical Chart (SVG) ----
  function renderHistory(validRows, met) {
    const svg = $('history-svg');
    const W = 600, H = 290;
    const pad = { l: 44, r: 18, t: 18, b: 36 };
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);

    const buckets = new Map();
    for (const r of validRows) {
      const y = r[C.y], v = r[met.col];
      if (y == null || y < state.from || v == null) continue;
      const b = Math.floor(y / state.bin) * state.bin;
      if (!buckets.has(b)) buckets.set(b, []);
      buckets.get(b).push(v);
    }

    const pts = [...buckets.entries()]
      .filter(([, arr]) => arr.length >= 5)
      .sort((a, b) => a[0] - b[0])
      .map(([yr, arr]) => {
        arr.sort((a, b) => a - b);
        return { yr, n: arr.length, p25: quantile(arr, 0.25), med: quantile(arr, 0.5), p75: quantile(arr, 0.75), avg: mean(arr) };
      });

    if (pts.length < 2) {
      svg.innerHTML = `<text x="${W/2}" y="${H/2}" text-anchor="middle" fill="var(--text-muted)" font-size="13">${esc(tr().histEmpty)}</text>`;
      return;
    }

    const minX = pts[0].yr, maxX = pts[pts.length - 1].yr;
    const allY = pts.flatMap(p => [p.p25, p.p75]);
    let minY = Math.min(...allY), maxY = Math.max(...allY);
    const yPad = (maxY - minY) * 0.14 || 2;
    minY -= yPad; maxY += yPad;

    const sx = x => pad.l + ((x - minX) / (maxX - minX || 1)) * (W - pad.l - pad.r);
    const sy = y => pad.t + (1 - (y - minY) / (maxY - minY || 1)) * (H - pad.t - pad.b);

    let html = '';
    // Gridlines
    const ticks = 4;
    for (let i = 0; i <= ticks; i++) {
      const yv = minY + ((maxY - minY) * i) / ticks;
      const yp = sy(yv).toFixed(1);
      html += `<line x1="${pad.l}" x2="${W - pad.r}" y1="${yp}" y2="${yp}" stroke="var(--border)" stroke-dasharray="3 3" />`;
      html += `<text x="${pad.l - 7}" y="${yp}" text-anchor="end" dominant-baseline="central" font-size="10.5" fill="var(--text-muted)" font-family="var(--mono)">${yv.toFixed(0)}</text>`;
    }

    // X ticks
    const step = state.from <= 1880 ? 20 : 10;
    for (let yr = Math.ceil(minX / step) * step; yr <= maxX; yr += step) {
      const xp = sx(yr).toFixed(1);
      html += `<text x="${xp}" y="${H - 12}" text-anchor="middle" font-size="10.5" fill="var(--text-muted)" font-family="var(--mono)">${yr}</text>`;
    }

    // IQR band polygon
    const topPts = pts.map(p => `${sx(p.yr).toFixed(1)},${sy(p.p75).toFixed(1)}`).join(' ');
    const botPts = [...pts].reverse().map(p => `${sx(p.yr).toFixed(1)},${sy(p.p25).toFixed(1)}`).join(' ');
    html += `<polygon points="${topPts} ${botPts}" fill="var(--accent)" opacity="0.14" />`;

    // Median line
    const linePts = pts.map(p => `${sx(p.yr).toFixed(1)},${sy(p.med).toFixed(1)}`).join(' ');
    html += `<polyline points="${linePts}" fill="none" stroke="var(--accent)" stroke-width="2.4" stroke-linejoin="round" />`;

    // Interactive points
    pts.forEach((p, i) => {
      const cx = sx(p.yr).toFixed(1), cy = sy(p.med).toFixed(1);
      html += `<circle cx="${cx}" cy="${cy}" r="3.6" fill="var(--surface)" stroke="var(--accent)" stroke-width="2" />`;
      html += `<circle cx="${cx}" cy="${cy}" r="14" fill="transparent" style="cursor:pointer;" data-pi="${i}" />`;
    });

    svg.innerHTML = html;
    for (const c of svg.querySelectorAll('circle[data-pi]')) {
      const p = pts[Number(c.getAttribute('data-pi'))];
      const lbl = `${p.yr}–${Math.min(2026, p.yr + state.bin - 1)}`;
      c.onmouseenter = ev => showTip(ev,
        `<strong>${lbl}</strong> (${p.n.toLocaleString()} acts)<br>` +
        `<span class="tm">Median ${esc(met.label)}: ${p.med.toFixed(1)}</span><br>` +
        `<span class="tm">Mean: ${p.avg.toFixed(1)}</span><br>` +
        `<span class="tm">IQR: ${p.p25.toFixed(1)} – ${p.p75.toFixed(1)}</span>`
      );
      c.onmousemove = moveTip;
      c.onmouseleave = hideTip;
    }
  }

  // ---- Domain Bars ----
  function renderDomains(validRows, met) {
    const doms = DOMAINS();
    const byD = new Map();
    for (const r of validRows) {
      const d = r[C.d], v = r[met.col];
      if (!doms[d] || v == null) continue;
      if (!byD.has(d)) byD.set(d, []);
      byD.get(d).push(v);
    }
    const items = Object.keys(doms).map(Number)
      .filter(d => byD.has(d))
      .map(d => ({ d, name: doms[d], avg: mean(byD.get(d)), n: byD.get(d).length }));
    if (!items.length) { $('domain-list').innerHTML = '<div style="color:var(--text-muted)">No data.</div>'; return; }

    const minV = Math.min(...items.map(x => x.avg));
    const maxV = Math.max(...items.map(x => x.avg));
    const span = maxV - minV || 1;
    items.sort((a, b) => met.higherIsHarder ? b.avg - a.avg : a.avg - b.avg);

    $('domain-list').innerHTML = items.map(it => {
      let t = (it.avg - minV) / span;
      if (!met.higherIsHarder) t = 1 - t;
      const pct = Math.max(8, Math.round((it.avg / (maxV * 1.05 || 1)) * 100));
      const active = String(it.d) === state.domain ? ' active' : '';
      return `
        <div class="dom-row${active}" data-d="${it.d}" title="${esc(it.name)} (${it.n} acts)">
          <div class="dom-name">${esc(it.name)}</div>
          <div class="dom-track"><div class="dom-fill" style="width:${pct}%;background:${difficultyColor(t)};"></div></div>
          <div class="dom-val">${it.avg.toFixed(1)}</div>
        </div>`;
    }).join('');

    for (const el of $('domain-list').querySelectorAll('.dom-row')) {
      el.onclick = () => {
        const d = el.getAttribute('data-d');
        state.domain = state.domain === d ? 'all' : d;
        $('f-domain').value = state.domain;
        render();
      };
    }
  }

  // ---- Tables ----
  function renderCantonTable(noCantonValid) {
    const byJ = new Map();
    for (const r of noCantonValid) {
      if (!byJ.has(r[C.j])) byJ.set(r[C.j], { j: r[C.j], lix: [], r: [], nat: [], asl: [], cpk: [], langs: new Set() });
      const b = byJ.get(r[C.j]);
      b.lix.push(r[C.lix]); if (r[C.r] != null) b.r.push(r[C.r]); if (r[C.nat] != null) b.nat.push(r[C.nat]);
      b.asl.push(r[C.asl]); b.cpk.push(r[C.cpk]); b.langs.add(r[C.l]);
    }
    const items = [...byJ.values()].map(b => ({
      j: b.j, n: b.lix.length, lix: mean(b.lix), r: mean(b.r),
      nat: b.langs.size === 1 ? mean(b.nat) : null,
      lang: b.langs.size === 1 ? [...b.langs][0] : 'mix',
      asl: mean(b.asl), cpk: mean(b.cpk),
    }));

    items.sort((a, b) => {
      const k = state.sortKey;
      const av = a[k] ?? -999, bv = b[k] ?? -999;
      if (typeof av === 'string') return state.sortDir * av.localeCompare(bv);
      return state.sortDir * (av - bv);
    });

    $('canton-table').querySelector('tbody').innerHTML = items.map(it => {
      const natStr = it.nat != null ? `${it.nat.toFixed(1)}` : '—';
      const active = state.canton === it.j ? ' style="background:var(--accent-soft);font-weight:650;"' : '';
      return `
        <tr class="click-row" data-j="${it.j}"${active}>
          <td><span class="pill${it.j === 'CH' ? ' ch' : ''}">${it.j}</span> <span style="color:var(--text-muted);font-size:11px;">${it.lang.toUpperCase()}</span></td>
          <td class="num">${it.n.toLocaleString()}</td>
          <td class="num"><strong>${it.lix.toFixed(1)}</strong></td>
          <td class="num">${it.r != null ? it.r.toFixed(1) + '%' : '—'}</td>
          <td class="num">${natStr}</td>
          <td class="num">${it.asl.toFixed(1)}</td>
          <td class="num">${it.cpk.toFixed(1)}</td>
        </tr>`;
    }).join('');

    for (const tr of $('canton-table').querySelectorAll('tbody tr')) {
      tr.onclick = () => {
        const j = tr.getAttribute('data-j');
        state.canton = state.canton === j ? 'all' : j;
        $('f-canton').value = state.canton;
        render();
      };
    }
  }

  function renderExtremeTable(validRows, met) {
    const pool = validRows.filter(r => r[C.w] >= 200 && r[met.col] != null);
    if (state.extMode === 'long') pool.sort((a, b) => b[C.w] - a[C.w]);
    else if (state.extMode === 'hard') pool.sort((a, b) => met.higherIsHarder ? b[met.col] - a[met.col] : a[met.col] - b[met.col]);
    else pool.sort((a, b) => met.higherIsHarder ? a[met.col] - b[met.col] : b[met.col] - a[met.col]);

    const top = pool.slice(0, 25);
    $('extreme-table').querySelector('tbody').innerHTML = top.map(r => {
      const band = lixBand(r[C.lix]);
      const val = state.extMode === 'long' ? `LIX ${r[C.lix].toFixed(1)}` : `${r[met.col].toFixed(1)}`;
      return `
        <tr>
          <td>
            <div class="sr-badges">
              <span class="pill${r[C.j] === 'CH' ? ' ch' : ''}">${r[C.j]}</span>
              <span class="pill mono">${esc(r[C.sr])}</span>
              <span class="pill">${r[C.l].toUpperCase()}</span>
              ${r[C.y] ? `<span class="pill">${r[C.y]}</span>` : ''}
            </div>
            <a href="${esc(r[C.u])}" target="_blank" rel="noopener" style="color:var(--text);font-weight:550;">${esc(r[C.t].slice(0, 120))}${r[C.t].length > 120 ? '…' : ''} ↗</a>
          </td>
          <td class="num"><span class="score-chip ${band.cls}">${val}</span></td>
          <td class="num">${r[C.w].toLocaleString()}</td>
        </tr>`;
    }).join('');
  }

  // ---- Fuzzy Search (zero-dependency, accent- & typo-tolerant) ----
  function editDist1Or2(a, b) {
    const la = a.length, lb = b.length;
    if (Math.abs(la - lb) > 2) return 3;
    const prev = Array.from({ length: lb + 1 }, (_, i) => i);
    for (let i = 1; i <= la; i++) {
      let cur = [i];
      let rowMin = i;
      for (let j = 1; j <= lb; j++) {
        const cost = a[i - 1] === b[j - 1] ? 0 : 1;
        const v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
        cur.push(v);
        if (v < rowMin) rowMin = v;
      }
      if (rowMin > 2) return 3;
      for (let j = 0; j <= lb; j++) prev[j] = cur[j];
    }
    return prev[lb];
  }

  function buildSearchIndex() {
    SEARCH_INDEX = ROWS.map((r, i) => {
      const hay = norm(`${r[C.j]} ${r[C.sr]} ${r[C.a]} ${r[C.t]}`);
      return { i, hay, sr: norm(r[C.sr]), abbr: norm(r[C.a]), tokens: hay.split(/[^a-z0-9.]+/).filter(t => t.length >= 2) };
    });
  }

  function runSearch(q) {
    const box = $('search-results');
    const clearBtn = $('search-clear');
    const trimmed = q.trim();
    clearBtn.classList.toggle('visible', trimmed.length > 0);
    if (trimmed.length < 2) {
      box.classList.remove('open');
      $('search-count').textContent = '';
      return;
    }
    const qNorm = norm(trimmed);
    const qToks = qNorm.split(/\s+/).filter(Boolean);
    const scored = [];

    for (let k = 0; k < SEARCH_INDEX.length; k++) {
      const doc = SEARCH_INDEX[k];
      let sc = 0;
      let matchedAll = true;
      if (doc.sr === qNorm || doc.abbr === qNorm) sc += 120;
      else if (doc.sr.startsWith(qNorm)) sc += 60;

      for (const qt of qToks) {
        if (doc.hay.includes(qt)) {
          sc += qt.length >= 4 ? 18 : 10;
          if (doc.abbr === qt || doc.sr === qt) sc += 40;
        } else if (qt.length >= 4) {
          // Fuzzy token check (max edit distance 1 for len 4-6, 2 for len >= 7)
          const maxD = qt.length >= 7 ? 2 : 1;
          let bestD = 3;
          for (const dt of doc.tokens) {
            if (Math.abs(dt.length - qt.length) > maxD) continue;
            const d = editDist1Or2(qt, dt);
            if (d < bestD) { bestD = d; if (d === 1) break; }
          }
          if (bestD <= maxD) sc += (maxD === 2 && bestD === 2) ? 6 : 11;
          else { matchedAll = false; break; }
        } else {
          matchedAll = false;
          break;
        }
      }
      if (matchedAll && sc > 0) {
        // Slight boost for CH and longer core acts when tied
        const r = ROWS[doc.i];
        if (r[C.j] === 'CH') sc += 2;
        if (r[C.k] === 'law' || r[C.k] === 'constitution') sc += 1.5;
        scored.push({ i: doc.i, sc });
      }
    }

    const ts = tr();
    const types = TYPES();
    scored.sort((a, b) => b.sc - a.sc);
    $('search-count').textContent = ts.matches(scored.length);
    if (!scored.length) {
      box.innerHTML = `<div style="padding:16px;color:var(--text-muted);">${esc(ts.noMatches(trimmed))}</div>`;
      box.classList.add('open');
      return;
    }

    box.innerHTML = scored.slice(0, 18).map(({ i }) => {
      const r = ROWS[i];
      const band = lixBand(r[C.lix]);
      const extraDe = r[C.l] === 'de' && r[C.nat2] != null ? ` · Amstad ${r[C.nat2].toFixed(0)}` : '';
      return `
        <div class="sr-row">
          <div>
            <div class="sr-badges">
              <span class="pill${r[C.j] === 'CH' ? ' ch' : ''}">${r[C.j]}</span>
              <span class="pill mono">${esc(r[C.sr])}</span>
              <span class="pill">${r[C.l].toUpperCase()}</span>
              ${r[C.a] ? `<span class="pill mono">${esc(r[C.a])}</span>` : ''}
              ${r[C.y] ? `<span class="pill">${r[C.y]}</span>` : ''}
              <span class="pill">${esc((types[r[C.k]] || r[C.k]).split(' / ')[0])}</span>
              ${r[C.w] < 100 ? `<span class="pill">${esc(ts.shortText)}</span>` : ''}
            </div>
            <div class="sr-title"><a href="${esc(r[C.u])}" target="_blank" rel="noopener">${esc(r[C.t])} ↗</a></div>
            ${r[C.rw] ? `<div class="rare-words"><span>${esc(ts.rareTerms)}</span> ${esc(r[C.rw])}</div>` : ''}
          </div>
          <div class="sr-scores">
            <span class="score-chip ${band.cls}">LIX ${r[C.lix].toFixed(1)} · ${band.txt}</span>
            <div class="sr-sub">${nativeLabel(r)}${extraDe}${r[C.r] != null ? ` · ${esc(ts.thRare.replace(' %',''))} ${r[C.r].toFixed(1)}%` : ''}</div>
            <div class="sr-sub">ASL ${r[C.asl].toFixed(1)}${r[C.cu] != null ? ` · CU ${r[C.cu].toFixed(1)}` : ''} · ${r[C.w].toLocaleString()} ${esc(ts.words)}</div>
          </div>
        </div>`;
    }).join('');
    box.classList.add('open');
  }

  // ---- Main Render ----
  function render() {
    const met = effectiveMetric();
    const descEl = $('metric-desc');
    if (descEl) {
      const dKey = met.key === 'nat' ? `nat_${state.lang}` : met.key;
      descEl.innerHTML = tr().metricDesc[dKey] || '';
    }
    const notice = $('metric-notice');
    if (met.fallback) {
      notice.textContent = tr().nativeFallback;
      notice.classList.add('visible');
    } else {
      notice.classList.remove('visible');
    }

    const allFiltered = getFiltered(false);
    const validFiltered = allFiltered.filter(r => r[C.w] >= 100);
    const noCantonValid = getFiltered(true).filter(r => r[C.w] >= 100);

    renderKpis(allFiltered, validFiltered, met);
    renderMap(noCantonValid, met);
    renderHistory(validFiltered, met);
    renderDomains(validFiltered, met);
    renderCantonTable(noCantonValid);
    renderExtremeTable(validFiltered, met);
  }

  // Wire controls
  ['f-canton','f-lang','f-domain','f-type','f-metric'].forEach(id => {
    $(id).addEventListener('change', e => {
      state[id.slice(2)] = e.target.value;
      render();
    });
  });
  $('f-reset').addEventListener('click', () => {
    state.canton = state.lang = state.domain = state.type = 'all';
    state.metric = 'lix';
    ['f-canton','f-lang','f-domain','f-type'].forEach(id => $(id).value = 'all');
    $('f-metric').value = 'lix';
    render();
  });
  $('bin-ctrl').addEventListener('click', e => {
    if (e.target.tagName !== 'BUTTON') return;
    state.bin = Number(e.target.dataset.bin);
    for (const b of $('bin-ctrl').querySelectorAll('button')) b.classList.toggle('active', b === e.target);
    render();
  });
  $('span-ctrl').addEventListener('click', e => {
    if (e.target.tagName !== 'BUTTON') return;
    state.from = Number(e.target.dataset.from);
    for (const b of $('span-ctrl').querySelectorAll('button')) b.classList.toggle('active', b === e.target);
    render();
  });
  $('ext-ctrl').addEventListener('click', e => {
    if (e.target.tagName !== 'BUTTON') return;
    state.extMode = e.target.dataset.mode;
    for (const b of $('ext-ctrl').querySelectorAll('button')) b.classList.toggle('active', b === e.target);
    render();
  });
  for (const th of $('canton-table').querySelectorAll('th[data-sort]')) {
    th.addEventListener('click', () => {
      const k = th.dataset.sort;
      if (state.sortKey === k) state.sortDir *= -1;
      else { state.sortKey = k; state.sortDir = k === 'j' ? 1 : -1; }
      render();
    });
  }

  let searchTimer = null;
  $('search-input').addEventListener('input', e => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => runSearch(e.target.value), 120);
  });
  $('search-clear').addEventListener('click', () => {
    $('search-input').value = '';
    runSearch('');
    $('search-input').focus();
  });

  $('lang-switch').addEventListener('click', e => {
    const l = e.target.getAttribute?.('data-ui');
    if (!l || !I18N[l] || l === uiLang) return;
    uiLang = l;
    localStorage.setItem('slr-ui-lang', l);
    applyUiLang();
    render();
    if ($('search-input').value.trim().length >= 2) runSearch($('search-input').value);
  });

  // Boot
  applyUiLang();
  Promise.all([
    fetch('data/laws.json').then(r => r.json()),
    fetch('data/meta.json').then(r => r.json()),
    fetch('data/swiss_cantons_svg.json').then(r => r.json()),
  ]).then(([laws, meta, svg]) => {
    ROWS = laws.rows;
    META_CACHE = meta;
    SVG_DATA = svg;
    applyUiLang();
    buildSearchIndex();
    $('loading').style.display = 'none';
    $('app').style.display = 'block';
    render();
  }).catch(err => {
    $('loading').textContent = 'Failed to load dataset: ' + err.message + ' (serve this folder over HTTP, e.g. GitHub Pages or npx serve docs).';
  });
})();
