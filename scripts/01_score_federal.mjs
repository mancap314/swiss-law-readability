import fs from 'node:fs';
import path from 'node:path';
import { decodeHtml, scoreText, classifyType, classifyDomain, extractYearFromTitle } from './scorer.mjs';

const SCRATCH = 'C:/Users/manue/.gemini/antigravity/brain/5aeb4fc7-a36a-45e6-ba13-fc53692e5410/scratch';
const OUT_DIR = 'C:/Users/manue/Documents/code/swiss-law-audit/swiss-law-readability/data/raw';
fs.mkdirSync(OUT_DIR, { recursive: true });

const HEADERS = { 'User-Agent': 'SwissLawReadability/1.0 (academic/civic-tech research)' };
const catalog = JSON.parse(fs.readFileSync(`${SCRATCH}/fedlex_v2_full_catalog.json`, 'utf8'));

function parseAkomaNtoso(xml) {
  // Remove footnotes and tables so only legal prose is scored
  const stripped = xml
    .replace(/<authorialNote\b[\s\S]*?<\/authorialNote>/gi, '')
    .replace(/<table\b[\s\S]*?<\/table>/gi, '')
    .replace(/<preamble\b[\s\S]*?<\/preamble>/gi, '');

  const titleM = xml.match(/<docTitle\b[^>]*>([\s\S]*?)<\/docTitle>/i);
  const shortM = xml.match(/<shortTitle\b[^>]*>([\s\S]*?)<\/shortTitle>/i);
  const title = titleM ? decodeHtml(titleM[1].replace(/<authorialNote\b[\s\S]*?<\/authorialNote>/gi, '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim() : '';
  const abbr = shortM ? decodeHtml(shortM[1].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim() : '';

  // Enactment year from FRBRdate
  let year = null;
  const enactM = xml.match(/<FRBRWork[\s\S]*?<FRBRdate[^>]*date=["'](\d{4})[^"']*["'][^>]*name=["'](?:jolux:dateDocument|enactment)["']/i)
    || xml.match(/<FRBRWork[\s\S]*?<FRBRdate[^>]*name=["'](?:jolux:dateDocument|enactment)["'][^>]*date=["'](\d{4})[^"']*["']/i)
    || xml.match(/<FRBRWork[\s\S]*?<FRBRdate[^>]*date=["'](\d{4})[^"']*["']/i);
  if (enactM) year = Number(enactM[1]);
  if (!year || year < 1790 || year > 2027) year = extractYearFromTitle(title);

  // Extract body prose from <p> elements inside <body> (skipping <num> and <heading>)
  const bodyM = stripped.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
  const body = (bodyM ? bodyM[1] : stripped)
    .replace(/<num\b[\s\S]*?<\/num>/gi, '')
    .replace(/<heading\b[\s\S]*?<\/heading>/gi, '');

  const chunks = [];
  for (const pm of body.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)) {
    const txt = decodeHtml(pm[1].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
    if (txt.length >= 10) chunks.push(txt);
  }
  return { title, abbr, year, text: chunks.join('\n') };
}

const tasks = [];
for (const act of catalog) {
  for (const lang of ['de', 'fr', 'it']) {
    if (act.langs?.[lang]?.url) {
      const eliSlug = act.uri.split('/eli/cc/')[1] || '';
      tasks.push({
        sr: act.sr,
        lang,
        url: act.langs[lang].url,
        webUrl: eliSlug ? `https://www.fedlex.admin.ch/eli/cc/${eliSlug}/${lang}` : '',
        date: act.langs[lang].date || '',
      });
    }
  }
}

console.log(`Federal tasks: ${tasks.length} (${catalog.length} acts)`);
const CONC = 25;
let idx = 0, ok = 0, fail = 0, skipShort = 0;
const rows = [];

async function worker() {
  while (idx < tasks.length) {
    const t = tasks[idx++];
    try {
      const r = await fetch(t.url, { headers: HEADERS, signal: AbortSignal.timeout(15000) });
      if (!r.ok) { fail++; continue; }
      const cl = Number(r.headers.get('content-length') || 0);
      if (cl > 8_000_000) { fail++; continue; }
      const xml = await r.text();
      const parsed = parseAkomaNtoso(xml);
      const sc = scoreText(parsed.text, t.lang);
      if (!sc) { skipShort++; continue; }
      ok++;
      rows.push({
        j: 'CH',
        sr: t.sr,
        l: t.lang,
        t: parsed.title || `SR ${t.sr}`,
        a: parsed.abbr || '',
        y: parsed.year,
        d: classifyDomain(t.sr),
        k: classifyType(parsed.title),
        u: t.webUrl,
        ...sc,
      });
    } catch {
      fail++;
    }
  }
}

await Promise.all(Array.from({ length: CONC }, worker));
rows.sort((a, b) => a.sr.localeCompare(b.sr, undefined, { numeric: true }) || a.l.localeCompare(b.l));

const outPath = path.join(OUT_DIR, 'CH.jsonl');
fs.writeFileSync(outPath, rows.map(r => JSON.stringify(r)).join('\n') + '\n');

console.log(`Done! ok=${ok}, skipShort=${skipShort}, fail=${fail}. Saved ${outPath}`);
console.log('\n--- Sanity check (known federal laws) ---');
for (const sr of ['101', '210', '220', '311.0', '641.20', '642.11']) {
  for (const l of ['de', 'fr', 'it']) {
    const row = rows.find(r => r.sr === sr && r.l === l);
    if (row) console.log(`SR ${sr.padEnd(6)} ${l.toUpperCase()} | y=${row.y} w=${String(row.w).padStart(6)} asl=${String(row.asl).padStart(4)} lw=${row.lw}% | LIX=${row.lix} nat=${row.nat}${row.nat2 != null ? ` (Amstad=${row.nat2})` : ''} cpk=${row.cpk}`);
  }
}
