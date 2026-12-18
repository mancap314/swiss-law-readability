import fs from 'node:fs';
import path from 'node:path';

const RAW_DIR = 'C:/Users/manue/Documents/code/swiss-law-audit/swiss-law-readability/data/raw';
const OUT_DIR = 'C:/Users/manue/Documents/code/swiss-law-audit/swiss-law-readability/docs/data';
fs.mkdirSync(OUT_DIR, { recursive: true });

// Copy canton SVG geometry
const svgSrc = 'C:/Users/manue/Documents/code/swiss-law-audit/swiss-law-audit/data/swiss_cantons_svg.json';
fs.copyFileSync(svgSrc, path.join(OUT_DIR, 'swiss_cantons_svg.json'));

const files = fs.readdirSync(RAW_DIR).filter(f => f.endsWith('.jsonl')).sort();
const seen = new Set();
const rows = [];
const byJurisdiction = {};
const byLang = {};
let droppedOutlier = 0;
let droppedDup = 0;

for (const f of files) {
  const lines = fs.readFileSync(path.join(RAW_DIR, f), 'utf8').split('\n');
  for (const line of lines) {
    if (!line.trim()) continue;
    let o;
    try { o = JSON.parse(line); } catch { continue; }
    const key = `${o.j}::${o.sr}::${o.l}`;
    if (seen.has(key)) { droppedDup++; continue; }
    seen.add(key);

    // Filter out obvious OCR/table-only artifacts
    if (!o.w || o.w < 30 || !o.lix || o.lix < 10 || o.lix > 140 || o.asl > 180) {
      droppedOutlier++;
      continue;
    }
    const y = (o.y && o.y >= 1790 && o.y <= 2027) ? o.y : null;

    rows.push([
      o.j, o.sr, o.l, o.t || `${o.j} ${o.sr}`, o.a || '', y,
      o.d ?? 0, o.k || 'other', o.u || '',
      o.w, o.s, o.asl, o.lw, o.lix, o.nat, o.nat2, o.cpk ?? 0,
      o.r ?? null, o.z ?? null, o.rw || '', o.cu ?? null,
    ]);
    byJurisdiction[o.j] = (byJurisdiction[o.j] || 0) + 1;
    byLang[o.l] = (byLang[o.l] || 0) + 1;
  }
}

// Sort deterministically: CH first, then cantons A-Z, then SR numeric
rows.sort((a, b) => {
  if (a[0] === 'CH' && b[0] !== 'CH') return -1;
  if (b[0] === 'CH' && a[0] !== 'CH') return 1;
  return a[0].localeCompare(b[0]) || String(a[1]).localeCompare(String(b[1]), undefined, { numeric: true }) || a[2].localeCompare(b[2]);
});

const payload = {
  built_at: new Date().toISOString().slice(0, 10),
  cols: ['j','sr','l','t','a','y','d','k','u','w','s','asl','lw','lix','nat','nat2','cpk','r','z','rw','cu'],
  rows,
};

const outJson = path.join(OUT_DIR, 'laws.json');
fs.writeFileSync(outJson, JSON.stringify(payload));
const sizeMb = (fs.statSync(outJson).size / (1024 * 1024)).toFixed(2);

const meta = {
  built_at: payload.built_at,
  total_rows: rows.length,
  unique_acts: new Set(rows.map(r => `${r[0]}::${r[1]}`)).size,
  with_year: rows.filter(r => r[5] !== null).length,
  min_words_for_avg: 100,
  by_jurisdiction: byJurisdiction,
  by_lang: byLang,
  dropped_dup: droppedDup,
  dropped_outlier: droppedOutlier,
};
fs.writeFileSync(path.join(OUT_DIR, 'meta.json'), JSON.stringify(meta, null, 2));

console.log(`Built ${outJson} (${sizeMb} MB)`);
console.log(`Rows: ${rows.length} | Unique acts: ${meta.unique_acts} | With year: ${meta.with_year}`);
console.log(`Dropped: dup=${droppedDup}, outlier=${droppedOutlier}`);
console.log('Jurisdictions:', Object.keys(byJurisdiction).length, byJurisdiction);
