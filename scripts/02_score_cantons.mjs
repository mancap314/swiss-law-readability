import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { decodeHtml, scoreText, classifyType, classifyDomain, extractYearFromTitle } from './scorer.mjs';

const execFileAsync = promisify(execFile);
const PDFTOTEXT = 'C:\\Program Files\\Git\\mingw64\\bin\\pdftotext.exe';
const OUT_DIR = 'C:/Users/manue/Documents/code/swiss-law-audit/swiss-law-readability/data/raw';
fs.mkdirSync(OUT_DIR, { recursive: true });

const HEADERS = { 'User-Agent': 'SwissLawReadability/1.0 (civic-tech research; polite rate limits)' };

const LEXWORK_HOSTS = {
  AG: 'gesetzessammlungen.ag.ch', AI: 'ai.clex.ch', AR: 'ar.clex.ch',
  BE: 'www.belex.sites.be.ch', BL: 'bl.clex.ch', BS: 'www.gesetzessammlung.bs.ch',
  FR: 'fr.clex.ch', GL: 'gl.clex.ch', GR: 'www.gr-lex.gr.ch',
  LU: 'srl.lu.ch', NW: 'nw.clex.ch', OW: 'ow.clex.ch',
  SG: 'www.gesetzessammlung.sg.ch', SH: 'sh.clex.ch', SO: 'bgs.so.ch',
  TG: 'www.rechtsbuch.tg.ch', UR: 'rechtsbuch.ur.ch', VS: 'vs.clex.ch', ZG: 'zg.clex.ch',
};

const CANTON_LANGS = {
  AG:['de'], AI:['de'], AR:['de'], BE:['de','fr'], BL:['de'], BS:['de'],
  FR:['fr','de'], GE:['fr'], GL:['de'], GR:['de','it'], JU:['fr'], LU:['de'],
  NE:['fr'], NW:['de'], OW:['de'], SG:['de'], SH:['de'], SO:['de'],
  SZ:['de'], TG:['de'], TI:['it'], UR:['de'], VD:['fr'], VS:['de','fr'],
  ZG:['de'], ZH:['de'],
};

const GE_DOMAIN_MAP = { A:1, B:1, C:2, D:6, E:3, F:1, G:1, H:7, I:9, J:8, K:8, L:7, M:8, N:9 };
const GL_DOMAIN_MAP = { I:1, II:2, III:3, IV:4, V:5, VI:6, VII:7, VIII:8, IX:9 };

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function fetchRetry(url, opts = {}, retries = 3) {
  for (let i = 0; i < retries; i++) {
    try {
      const r = await fetch(url, {
        ...opts,
        headers: { ...HEADERS, ...(opts.headers || {}) },
        signal: AbortSignal.timeout(opts.timeout || 25000),
      });
      if (r.status === 200 || r.status === 404 || r.status === 403 || r.status === 410) return r;
      if (r.status === 429 || r.status >= 500) { await sleep(1200 * (i + 1)); continue; }
      return r;
    } catch {
      await sleep(900 * (i + 1));
    }
  }
  return null;
}

function cleanHtml(h) {
  if (!h) return '';
  return decodeHtml(
    h.replace(/<script[\s\S]*?<\/script>/gi, ' ')
     .replace(/<style[\s\S]*?<\/style>/gi, ' ')
     .replace(/<table[\s\S]*?<\/table>/gi, ' ')
     .replace(/<p[^>]*class=["']?xMarginale["']?[^>]*>[\s\S]*?<\/p>/gi, ' ')
     .replace(/<a[^>]*class=["'][^"']*footnote[^"']*["'][^>]*>[\s\S]*?<\/a>/gi, '')
     .replace(/<sup[^>]*>[\s\S]*?<\/sup>/gi, '')
     .replace(/\r?\n/g, ' ')
     .replace(/<br\s*\/?>/gi, ' ')
     .replace(/<\/(?:p|div|li|tr)>/gi, '\n')
     .replace(/<[^>]+>/g, ' ')
  ).split('\n').map(l => l.replace(/[ \t]+/g, ' ').trim()).filter(Boolean).join('\n');
}

async function pdfBufferToText(buf) {
  if (!buf || buf.length < 100) return '';
  const tmp = path.join(os.tmpdir(), `slr_${Date.now()}_${Math.random().toString(36).slice(2)}.pdf`);
  try {
    fs.writeFileSync(tmp, buf);
    const { stdout } = await execFileAsync(PDFTOTEXT, ['-enc', 'UTF-8', '-nopgbrk', tmp, '-'], { maxBuffer: 20 * 1024 * 1024, timeout: 15000 });
    return stdout || '';
  } catch {
    return '';
  } finally {
    try { fs.unlinkSync(tmp); } catch {}
  }
}

function parseYear(str, fallbackTitle) {
  if (str) {
    const m = String(str).match(/\b(1[789]\d{2}|20[0-2]\d)\b/);
    if (m) return Number(m[1]);
  }
  return extractYearFromTitle(fallbackTitle);
}

function walkLexWork(node, lang, out) {
  if (!node || typeof node !== 'object') return;
  const t = node.type || '';
  if (t === 'footnote_reference' || t === 'footnote' || t === 'title') return;
  if (t === 'paragraph' || t === 'list_item' || t === 'content') {
    const hc = node.html_content?.[lang];
    if (hc) {
      const txt = cleanHtml(hc);
      if (txt) out.push(txt);
    }
  }
  for (const ch of node.children || []) walkLexWork(ch, lang, out);
}

async function pool(items, conc, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: conc }, async () => {
    while (i < items.length) await fn(items[i++]);
  }));
}

function loadDone(filePath) {
  const s = new Set();
  if (!fs.existsSync(filePath)) return s;
  for (const line of fs.readFileSync(filePath, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try { const o = JSON.parse(line); s.add(`${o.sr}::${o.l}`); } catch {}
  }
  return s;
}

function domainFor(canton, sr) {
  if (canton === 'GE') {
    const m = String(sr).trim().match(/^([A-Z])/i);
    if (m && GE_DOMAIN_MAP[m[1].toUpperCase()]) return GE_DOMAIN_MAP[m[1].toUpperCase()];
  }
  if (canton === 'GL') {
    const m = String(sr).trim().match(/^(VIII|VII|VI|IV|IX|III|II|I|V)\b/);
    if (m && GL_DOMAIN_MAP[m[1]]) return GL_DOMAIN_MAP[m[1]];
  }
  return classifyDomain(sr);
}

// 1. LexWork (19 cantons)
async function harvestLexWork(canton) {
  const host = LEXWORK_HOSTS[canton];
  const base = `https://${host}`;
  const langs = CANTON_LANGS[canton];
  const outPath = path.join(OUT_DIR, `${canton}.jsonl`);
  if (fs.existsSync(outPath) && fs.statSync(outPath).size > 5000 && process.argv.includes('--resume-skip')) {
    console.log(`[SKIP ${canton}] already exists`);
    return;
  }
  const done = loadDone(outPath);
  const idxR = await fetchRetry(`${base}/api/${langs[0]}/texts_of_law/lightweight_index`, { headers: { Accept: 'application/json' } });
  if (!idxR || idxR.status !== 200) { console.log(`[FAIL ${canton}] index`); return; }
  const idxData = await idxR.json();
  const srs = [];
  const seen = new Set();
  for (const items of Object.values(idxData)) {
    if (!Array.isArray(items)) continue;
    for (const it of items) {
      const sr = String(it.systematic_number || '').trim();
      if (sr && !seen.has(sr) && !it.abrogated) { seen.add(sr); srs.push(sr); }
    }
  }
  const fp = fs.openSync(outPath, 'a');
  let ok = 0, fail = 0;
  const tasks = [];
  for (const sr of srs) for (const lang of langs) if (!done.has(`${sr}::${lang}`)) tasks.push({ sr, lang });

  await pool(tasks, 4, async ({ sr, lang }) => {
    await sleep(40);
    const srPath = sr.split('/').map(encodeURIComponent).join('/');
    const r = await fetchRetry(`${base}/api/${lang}/texts_of_law/${srPath}/show_as_json`, { headers: { Accept: 'application/json' } });
    if (!r || r.status !== 200) { fail++; return; }
    try {
      const j = await r.json();
      const tol = j.text_of_law;
      if (!tol || tol.abrogated) return;
      const sv = tol.selected_version || tol.current_version || {};
      const title = cleanHtml(tol.title || '') || `${canton} ${sr}`;
      const abbr = cleanHtml(tol.abbreviation || '');
      const year = parseYear(tol.date_of_decision || sv.date_of_decision || sv.version_active_since, title);
      const chunks = [];
      if (sv.json_content?.document?.content) {
        walkLexWork(sv.json_content.document.content, lang, chunks);
      }
      let fullText = chunks.join('\n');
      if (fullText.length < 100 && sv.json_content) {
        // Fallback: grab any html_content string for this lang
        const raw = JSON.stringify(sv.json_content);
        const hc = [...raw.matchAll(new RegExp(`"html_content":\\{[^}]*"${lang}":"((?:\\\\.|[^"\\\\])*)"`, 'g'))]
          .map(m => { try { return cleanHtml(JSON.parse(`"${m[1]}"`)); } catch { return ''; } })
          .filter(Boolean);
        fullText = hc.join('\n');
      }
      const sc = scoreText(fullText, lang);
      if (!sc) return;
      const row = {
        j: canton, sr, l: lang, t: title.slice(0, 260), a: abbr.slice(0, 30),
        y: year, d: domainFor(canton, sr), k: classifyType(title),
        u: `${base}/app/${lang}/texts_of_law/${srPath}`,
        ...sc,
      };
      fs.writeSync(fp, JSON.stringify(row) + '\n');
      ok++;
    } catch { fail++; }
  });
  fs.closeSync(fp);
  console.log(`[DONE ${canton}] stubs=${srs.length} new=${ok} fail=${fail} total=${done.size + ok}`);
}

// 2. SIL (GE, NE)
async function harvestSil(canton) {
  const cfg = canton === 'GE'
    ? { base: 'https://silgeneve.ch/legis/program/books/rsg' }
    : { base: 'https://rsn.ne.ch/DATA/program/books/rsne' };
  const outPath = path.join(OUT_DIR, `${canton}.jsonl`);
  if (fs.existsSync(outPath) && fs.statSync(outPath).size > 5000 && process.argv.includes('--resume-skip')) return;
  const done = loadDone(outPath);
  const r = await fetchRetry(`${cfg.base}/content.htm`);
  if (!r || r.status !== 200) { console.log(`[FAIL ${canton}] toc`); return; }
  const toc = new TextDecoder('windows-1252').decode(await r.arrayBuffer());
  const stubs = [];
  const seen = new Set();
  for (const m of toc.matchAll(/href=['"]htm\/([^'"]+\.htm)['"]>([^<]+)</gi)) {
    const fname = m[1];
    if (seen.has(fname)) continue;
    seen.add(fname);
    const raw = decodeHtml(m[2].trim());
    const ms = raw.match(/^([A-Z]\s+\d+(?:\s+\d+(?:\.\d+)*)*|\d+(?:\.\d+)*[a-z]?)\s+(.*)$/);
    const sr = ms ? ms[1].replace(/\s+/g, ' ').trim() : fname.replace('.htm', '');
    const title = ms ? ms[2].trim() : raw;
    if (!done.has(`${sr}::fr`)) stubs.push({ sr, title, url: `${cfg.base}/htm/${fname}` });
  }
  const fp = fs.openSync(outPath, 'a');
  let ok = 0, fail = 0;
  await pool(stubs, 5, async st => {
    const lr = await fetchRetry(st.url);
    if (!lr || lr.status !== 200) { fail++; return; }
    const html = new TextDecoder('windows-1252').decode(await lr.arrayBuffer());
    const bm = html.match(/<body[^>]*>([\s\S]*)<\/body>/i);
    // cleanHtml already collapsed soft \r\n inside <p> tags while preserving </p> boundaries (matching LexWork/Fedlex)
    const text = cleanHtml(bm ? bm[1] : html);
    const sc = scoreText(text, 'fr');
    if (!sc) return;
    const row = {
      j: canton, sr: st.sr, l: 'fr', t: st.title.slice(0, 260), a: '',
      y: extractYearFromTitle(st.title) || extractYearFromTitle(text.slice(0, 600)),
      d: domainFor(canton, st.sr), k: classifyType(st.title), u: st.url, ...sc,
    };
    fs.writeSync(fp, JSON.stringify(row) + '\n');
    ok++;
  });
  fs.closeSync(fp);
  console.log(`[DONE ${canton}] new=${ok} fail=${fail} total=${done.size + ok}`);
}

// 3. VD BLV
async function harvestVd() {
  const base = 'https://prestations.vd.ch/pub/blv-publication';
  const outPath = path.join(OUT_DIR, 'VD.jsonl');
  if (fs.existsSync(outPath) && fs.statSync(outPath).size > 5000 && process.argv.includes('--resume-skip')) return;
  const done = loadDone(outPath);
  const r = await fetchRetry(`${base}/api/actes/rechercher?textes=ABREVIATION%2CCOTE%2CTITRE&statuts=EN_VIGUEUR&importances=MAJEUR&categories=CONSOLIDE&sortBy=COTE`, {
    headers: { Accept: 'application/json', Referer: `${base}/` },
  });
  if (!r || r.status !== 200) { console.log('[FAIL VD] index'); return; }
  const acts = await r.json();
  const todo = acts.filter(a => !done.has(`${a.cote}::fr`));
  const fp = fs.openSync(outPath, 'a');
  let ok = 0, fail = 0;
  await pool(todo, 3, async a => {
    await sleep(120);
    const cat = (a.categorie || 'CONSOLIDE').toUpperCase();
    const vr = await fetchRetry(`${base}/api/actes/${cat}?id=${a.id}&cote=${encodeURIComponent(a.cote)}`, {
      headers: { Accept: 'application/json', Referer: `${base}/` },
    });
    if (!vr || vr.status !== 200) { fail++; return; }
    try {
      const versions = await vr.json();
      const cur = versions.find(v => v.versionType === 'ACTUELLE') || versions.filter(v => v.statut === 'EN_VIGUEUR').pop() || versions.pop();
      if (!cur?.htmlId) { fail++; return; }
      const hr = await fetchRetry(`${base}/api/actes/${cur.htmlId}/html`, { headers: { Referer: `${base}/` } });
      if (!hr || hr.status !== 200) { fail++; return; }
      const rawHtml = (await hr.text())
        .replace(/<div[^>]*class="[^"]*akn-modifiant[^"]*"[^>]*>[\s\S]*?<\/div>/gi, '');
      const text = cleanHtml(rawHtml);
      const sc = scoreText(text, 'fr');
      if (!sc) return;
      const title = a.titreCompletSansCote || a.titre || `VD ${a.cote}`;
      const row = {
        j: 'VD', sr: String(a.cote), l: 'fr', t: title.slice(0, 260), a: (a.abreviation || '').slice(0, 30),
        y: parseYear(a.dateAdoption || a.dateMiseEnVigueur, title),
        d: classifyDomain(a.cote), k: classifyType(title),
        u: `${base}/actes/${cat.toLowerCase()}/${encodeURIComponent(a.cote)}?id=${a.id}`, ...sc,
      };
      fs.writeSync(fp, JSON.stringify(row) + '\n');
      ok++;
    } catch { fail++; }
  });
  fs.closeSync(fp);
  console.log(`[DONE VD] total_acts=${acts.length} new=${ok} fail=${fail}`);
}

// 4. TI RLeggi
async function harvestTi() {
  const base = 'https://www3.ti.ch/CAN/RLeggi/public/index.php';
  const outPath = path.join(OUT_DIR, 'TI.jsonl');
  if (fs.existsSync(outPath) && fs.statSync(outPath).size > 5000 && process.argv.includes('--resume-skip')) return;
  const done = loadDone(outPath);
  const r = await fetchRetry(`${base}/raccolta-leggi/elenco-atti`);
  if (!r || r.status !== 200) { console.log('[FAIL TI] index'); return; }
  const html = await r.text();
  const seen = new Map();
  for (const m of html.matchAll(/href="[^"]*legge-piatta\/num\/(\d+)"[^>]*>([^<]+)</gi)) {
    if (!seen.has(m[1])) seen.set(m[1], decodeHtml(m[2].trim()));
  }
  const items = [...seen.entries()];
  const fp = fs.openSync(outPath, 'a');
  let ok = 0, fail = 0;
  await pool(items, 4, async ([lid, titleStub]) => {
    await sleep(80);
    const url = `${base}/raccolta-leggi/legge-piatta/num/${lid}`;
    const lr = await fetchRetry(url);
    if (!lr || lr.status !== 200) { fail++; return; }
    const page = await lr.text();
    const h1m = page.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
    const rawH1 = h1m ? decodeHtml(h1m[1].replace(/<[^>]+>/g, ' ')).trim() : titleStub;
    const ms = rawH1.match(/^(\d+(?:\.\d+)*)\s+(.*)$/);
    const sr = ms ? ms[1] : lid;
    const title = ms ? ms[2].trim() : rawH1;
    if (done.has(`${sr}::it`)) return;
    const body = page.replace(/<(?:nav|header|footer|script|style)[^>]*>[\s\S]*?<\/(?:nav|header|footer|script|style)>/gi, '');
    const text = cleanHtml(body);
    const sc = scoreText(text, 'it');
    if (!sc) return;
    const row = {
      j: 'TI', sr, l: 'it', t: title.slice(0, 260), a: '',
      y: extractYearFromTitle(title) || extractYearFromTitle(text.slice(0, 800)),
      d: classifyDomain(sr), k: classifyType(title), u: url, ...sc,
    };
    fs.writeSync(fp, JSON.stringify(row) + '\n');
    ok++;
  });
  fs.closeSync(fp);
  console.log(`[DONE TI] items=${items.length} new=${ok} fail=${fail}`);
}

// 5. ZH (zh.ch JSON + PDF via pdftotext)
async function harvestZh() {
  const searchUrl = 'https://www.zh.ch/de/politik-staat/gesetze-beschluesse/gesetzessammlung/_jcr_content/main/lawcollectionsearch_312548694.zhweb-zhlex-ls.zhweb-cache.json';
  const outPath = path.join(OUT_DIR, 'ZH.jsonl');
  if (fs.existsSync(outPath) && fs.statSync(outPath).size > 5000 && process.argv.includes('--resume-skip')) return;
  const done = loadDone(outPath);
  const stubs = [];
  let page = 0, total = null;
  while (true) {
    const r = await fetchRetry(page > 0 ? `${searchUrl}?page=${page}` : searchUrl);
    if (!r || r.status !== 200) break;
    const d = await r.json();
    if (total === null) total = d.numberOfResults || 0;
    const res = d.data || [];
    if (!res.length) break;
    stubs.push(...res);
    if (stubs.length >= total) break;
    page++;
  }
  const active = stubs.filter(l => !l.withdrawalDate && l.referenceNumber && !done.has(`${l.referenceNumber}::de`));
  const fp = fs.openSync(outPath, 'a');
  let ok = 0, fail = 0;
  await pool(active, 4, async law => {
    const sr = String(law.referenceNumber).trim();
    const detailUrl = `https://www.zh.ch${law.link}`;
    const dr = await fetchRetry(detailUrl);
    if (!dr || dr.status !== 200) { fail++; return; }
    const html = await dr.text();
    const pm = html.match(/href="(https?:\/\/[^"]*\.pdf[^"]*|https?:\/\/notes\.zh\.ch\/[^"]*OpenAttachment[^"]*)"/i);
    if (!pm) { fail++; return; }
    const pr = await fetchRetry(decodeHtml(pm[1]));
    if (!pr || pr.status !== 200) { fail++; return; }
    const buf = Buffer.from(await pr.arrayBuffer());
    const text = await pdfBufferToText(buf);
    const sc = scoreText(text, 'de');
    if (!sc) { fail++; return; }
    const title = law.enactmentTitle || `ZH ${sr}`;
    const row = {
      j: 'ZH', sr, l: 'de', t: title.slice(0, 260), a: '',
      y: parseYear(law.enactmentDate, title),
      d: classifyDomain(sr), k: classifyType(title), u: detailUrl, ...sc,
    };
    fs.writeSync(fp, JSON.stringify(row) + '\n');
    ok++;
  });
  fs.closeSync(fp);
  console.log(`[DONE ZH] active=${active.length} new=${ok} fail=${fail}`);
}

// 6. LexFind (JU, SZ)
async function harvestLexFind(canton) {
  const entityId = { JU: 11, SZ: 19, ZH: 26 }[canton];
  const lang = canton === 'JU' ? 'fr' : 'de';
  const base = 'https://www.lexfind.ch/api/fe';
  const outPath = path.join(OUT_DIR, `${canton}.jsonl`);
  if (fs.existsSync(outPath) && fs.statSync(outPath).size > 5000 && process.argv.includes('--resume-skip')) return;
  const done = loadDone(outPath);
  const laws = new Map();
  const seeds = lang === 'fr' ? ['de', 'art'] : ['der', 'Art'];
  for (const seed of seeds) {
    const r = await fetchRetry(`${base}/${lang}/fulltext-search`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        search_text: seed, active_only: true, search_in_systematic_number: false,
        search_in_title: true, search_in_keywords: true, search_in_content: true,
        use_global_systematics: true, entity_filter: [entityId],
        systematic_filter: [], category_filter: [], direct_search: false,
      }),
    });
    if (!r || r.status !== 200) continue;
    const d = await r.json();
    if (!d.id) continue;
    let p = 1, total = null;
    while (true) {
      const r2 = await fetchRetry(`${base}/${lang}/fulltext-search/${d.id}?session_id=${d.session_id || ''}&page_no=${p}&results_per_page=60`, { headers: { Accept: 'application/json' } });
      if (!r2 || r2.status !== 200) break;
      const d2 = await r2.json();
      const tols = d2.texts_of_law_with_matches || [];
      if (!tols.length) break;
      for (const tol of tols) {
        if (!tol.id || laws.has(tol.id)) continue;
        const m0 = tol.matches?.[0] || {};
        const sr = String(tol.systematic_number || '').trim();
        if (!sr || done.has(`${sr}::${lang}`)) continue;
        laws.set(tol.id, {
          id: tol.id, sr,
          title: decodeHtml((m0.title_hl || m0.title || '').replace(/<[^>]+>/g, '')).trim(),
          url: `https://www.lexfind.ch/tol/${tol.id}/${lang}`,
          since: m0.version_active_since || '',
        });
      }
      if (total === null) total = (d2.results || []).reduce((s, x) => s + (x.number_of_results || 0), 0);
      if (p >= Math.ceil(total / 60)) break;
      p++;
    }
  }
  const fp = fs.openSync(outPath, 'a');
  let ok = 0, fail = 0;
  await pool([...laws.values()], 3, async l => {
    await sleep(100);
    const pr = await fetchRetry(l.url);
    if (!pr || pr.status !== 200) { fail++; return; }
    const ct = pr.headers.get('content-type') || '';
    const buf = Buffer.from(await pr.arrayBuffer());
    const text = ct.includes('pdf') || buf.slice(0, 4).toString() === '%PDF'
      ? await pdfBufferToText(buf)
      : cleanHtml(buf.toString('utf8'));
    const sc = scoreText(text, lang);
    if (!sc) { fail++; return; }
    const row = {
      j: canton, sr: l.sr, l: lang, t: (l.title || `${canton} ${l.sr}`).slice(0, 260), a: '',
      y: extractYearFromTitle(l.title) || parseYear(l.since, l.title),
      d: classifyDomain(l.sr), k: classifyType(l.title), u: l.url, ...sc,
    };
    fs.writeSync(fp, JSON.stringify(row) + '\n');
    ok++;
  });
  fs.closeSync(fp);
  console.log(`[DONE ${canton}] discovered=${laws.size} new=${ok} fail=${fail}`);
}

const filterArg = process.argv.find(a => a.startsWith('--only='));
const targets = filterArg
  ? filterArg.slice(7).split(',').map(s => s.trim().toUpperCase())
  : Object.keys(CANTON_LANGS);

console.log(`Starting cantonal scoring for ${targets.length} cantons: ${targets.join(', ')}`);
// Run 6 cantons concurrently (different hosts, so super polite per host!)
await pool(targets, 6, async c => {
  try {
    if (LEXWORK_HOSTS[c]) await harvestLexWork(c);
    else if (c === 'GE' || c === 'NE') await harvestSil(c);
    else if (c === 'VD') await harvestVd();
    else if (c === 'TI') await harvestTi();
    else if (c === 'ZH' || c === 'JU' || c === 'SZ') await harvestLexFind(c);
  } catch (e) {
    console.log(`[ERR ${c}]`, e.message);
  }
});
console.log('ALL TARGET CANTONS FINISHED.');
