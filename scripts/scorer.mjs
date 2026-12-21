/*
 * Deterministic Swiss-law readability scorer (DE / FR / IT).
 * Abbreviation-aware sentence splitting + language-native metrics + LIX + Zipf lexical rarity.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FREQ_DIR = path.resolve(__dirname, '../data/freq');

const ZIPF_CACHE = {};
function loadZipf(lang) {
  if (ZIPF_CACHE[lang]) return ZIPF_CACHE[lang];
  const file = path.join(FREQ_DIR, `${lang}_ch.txt`);
  const map = new Map();
  if (!fs.existsSync(file)) {
    ZIPF_CACHE[lang] = { map, total: 1, floor: 2.0 };
    return ZIPF_CACHE[lang];
  }
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  let total = 0;
  for (const line of lines) {
    if (!line) continue;
    const sp = line.indexOf(' ');
    if (sp <= 0) continue;
    let w = line.slice(0, sp).toLowerCase();
    const c = Number(line.slice(sp + 1));
    if (!c) continue;
    if (lang === 'de') w = w.replace(/ß/g, 'ss'); // Swiss Standard German normalization
    total += c;
    map.set(w, (map.get(w) || 0) + c);
  }
  // Convert raw counts to Zipf = log10(count * 1e9 / total)
  for (const [w, c] of map.entries()) {
    map.set(w, Math.log10((c * 1e9) / total));
  }
  ZIPF_CACHE[lang] = { map, total, floor: 2.0, memo: new Map(), partsMemo: new Map() };
  return ZIPF_CACHE[lang];
}

const DE_FUGEN = ['', 's', 'es', 'n', 'en', 'e'];
const DE_INFL = ['en', 'er', 'es', 'em', 'e', 's', 'n'];
const FR_ELIDE = { lorsqu: 'lorsque', puisqu: 'puisque', quoiqu: 'quoique', jusqu: 'jusque', presqu: 'presque', quelqu: 'quelque' };
const IT_ELIDE = { dev: 'deve', quest: 'questo', quell: 'quello', senz: 'senza', anch: 'anche', allor: 'allora', finch: 'finché', purch: 'purché', bench: 'benché', poich: 'poiché' };

function deBaseZipf(w, zMap, floor) {
  let best = zMap.has(w) ? zMap.get(w) : floor;
  if (w.length >= 7 && best < 3.6) {
    for (const suf of DE_INFL) {
      if (w.endsWith(suf) && w.length - suf.length >= 5) {
        const stem = w.slice(0, -suf.length);
        const zs = zMap.get(stem);
        if (zs && zs > best) best = zs;
        const zse = zMap.get(stem + 'e');
        if (zse && zse > best) best = zse;
      }
    }
  }
  return best;
}

function deCompoundZipf(w, zMap, floor, memo, depth = 0) {
  const key = depth === 0 ? w : `${w}:${depth}`;
  if (memo.has(key)) return memo.get(key);
  let best = deBaseZipf(w, zMap, floor);
  if (depth < 2 && w.length >= 8 && best < 3.6) {
    for (let i = 4; i <= w.length - 4; i++) {
      const zl = zMap.get(w.slice(0, i));
      if (!zl || zl <= best) continue;
      for (const f of DE_FUGEN) {
        if (f && !w.startsWith(f, i)) continue;
        const right = w.slice(i + f.length);
        if (right.length < 4) continue;
        const cand = Math.min(zl, deCompoundZipf(right, zMap, floor, memo, depth + 1));
        if (cand > best) best = cand;
      }
    }
  }
  memo.set(key, best);
  return best;
}

// Count constituent content words (1..3) in a German compound >= 8 chars
function deCompoundParts(w, zMap, memo, depth = 0) {
  const key = depth === 0 ? w : `${w}:${depth}`;
  if (memo.has(key)) return memo.get(key);
  let best = { n: 1, score: zMap.get(w) ?? 2.0 };
  if (depth < 2 && w.length >= 8) {
    for (let i = 4; i <= w.length - 4; i++) {
      const zl = zMap.get(w.slice(0, i));
      if (!zl || zl < 3.4) continue;
      for (const f of DE_FUGEN) {
        if (f && !w.startsWith(f, i)) continue;
        const right = w.slice(i + f.length);
        if (right.length < 4) continue;
        const sub = deCompoundParts(right, zMap, memo, depth + 1);
        const minZ = Math.min(zl, sub.score);
        if (minZ >= 3.4 && (minZ > best.score || (w.length >= 11 && minZ >= 3.8 && best.n === 1))) {
          if (sub.n + 1 > best.n || minZ > best.score) best = { n: sub.n + 1, score: minZ };
        }
      }
    }
  }
  memo.set(key, best);
  return best;
}

// Common abbreviations ending with "." in Swiss legal texts (DE/FR/IT)
const ABBREV_RE = new RegExp(
  '\\b(?:' +
    // Shared / structural
    'art|abs|al|cpv|lit|let|lett|ziff|ch|n|nr|no|bst|sr|rs|as|ro|ru|bbl|ff|lgbl|lr|sgs|bsg|rsg|rsv|rsf|bgs|gs|os|ls|srl|ss|f|ff|vgl|cf|etc|usw|bzw|ca|evtl|inkl|exkl|max|min|mio|mrd|fr|chf|eur|usd|tel|fax|dr|prof|st|geb|gest|insb|i\\.v\\.m|d\\.h|u\\.a|z\\.b|m\\.w\\.h|sog|gem|betr|bzgl|entspr|evt|ggf|hrs|id|i\\.s|i\\.s\\.v|k|l|m|n\\.f|o\\.ä|p|p\\.ex|par|r|rd|s|s\\.a|sq|sqq|t|u\\.u|v|v\\.a|vs|z\\.t|z\\.z|z\\.hd' +
    // French
    '|env|éd|éd|ex|janv|févr|avr|juill|sept|oct|nov|déc|mm|mme|mlle|ste|suppl|vol|chap|sect|paragr|c\\.à\\.d|not|préc|suiv' +
    // Italian
    '|gen|feb|mar|apr|mag|giu|lug|ago|set|ott|dic|ecc|es|pag|pp|cfr|seg|segg|lett|num|sig|dott|avv|ing|s\\.r\\.l|s\\.p\\.a|c\\.d|ovv|oss|p\\.es|artt' +
    // German months
    '|jan|feb|mär|apr|jun|jul|aug|sep|okt|nov|dez' +
  ')\\.',
  'gi'
);

export function decodeHtml(s) {
  return s
    .replace(/&nbsp;|&#160;/g, ' ')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'")
    .replace(/&uuml;/g, 'ü').replace(/&Uuml;/g, 'Ü')
    .replace(/&auml;/g, 'ä').replace(/&Auml;/g, 'Ä')
    .replace(/&ouml;/g, 'ö').replace(/&Ouml;/g, 'Ö')
    .replace(/&szlig;/g, 'ß')
    .replace(/&eacute;/g, 'é').replace(/&egrave;/g, 'è').replace(/&ecirc;/g, 'ê').replace(/&euml;/g, 'ë')
    .replace(/&aacute;/g, 'á').replace(/&agrave;/g, 'à').replace(/&acirc;/g, 'â')
    .replace(/&oacute;/g, 'ó').replace(/&ograve;/g, 'ò').replace(/&ocirc;/g, 'ô')
    .replace(/&uacute;/g, 'ú').replace(/&ugrave;/g, 'ù').replace(/&ucirc;/g, 'û')
    .replace(/&iacute;/g, 'í').replace(/&igrave;/g, 'ì').replace(/&icirc;/g, 'î').replace(/&iuml;/g, 'ï')
    .replace(/&ccedil;/g, 'ç').replace(/&laquo;/g, '«').replace(/&raquo;/g, '»')
    .replace(/&ndash;|&mdash;/g, ' - ').replace(/&sect;/g, '§')
    .replace(/&#(\d+);/g, (_, n) => { const c = Number(n); return c > 31 && c < 65535 ? String.fromCharCode(c) : ' '; });
}

export function cleanLegalText(raw) {
  if (!raw) return '';
  let t = raw
    // Remove boilerplate repeal/amendment placeholders
    .replace(/\b(?:aufgehoben|abrogé(?:e|s)?|abrogat[oaie])\b/gi, ' ')
    // Remove isolated article/section numbers at line start like "Art. 12a" or "1)"
    .replace(/^\s*(?:Art\.?|Article|Articolo|Artikel|§)\s*\d+[a-z]*(?:\s*(?:bis|ter|quater))?\.?\s*/gim, '')
    .replace(/^\s*(?:\d+[a-z]?[.)]|[a-z]{1,2}\))\s+/gim, '')
    // Remove inline URLs
    .replace(/https?:\/\/\S+/gi, ' ')
    // Collapse whitespace
    .replace(/\r/g, '')
    .replace(/[ \t]+/g, ' ');
  return t.trim();
}

export function splitSentences(text) {
  if (!text) return [];
  // Protect decimals (12.5), SR numbers (311.0, 142.201), dates (12. 12. 2020 or 12.12.2020), and ordinals (1. Januar)
  let safe = text
    .replace(/(\d)\.(\d)/g, '$1\u0001$2')
    .replace(/(\d{1,2})\.\s*(?=(?:Januar|Februar|März|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember|Abs|Art|Ziff|Bst|Buchstabe|Kapitel|Titel|Teil|Abschnitt|Jahrhundert|Mal|Instanz|Klasse|Stufe|janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre)\b)/gi, '$1\u0001 ')
    // Multi-dot abbreviations like z. B., d. h., u. a., i. S. v., c.-à-d.
    .replace(/\b([a-zA-Z])\.(\s*)([a-zA-Z])\./g, '$1\u0001$2$3\u0001')
    .replace(ABBREV_RE, m => m.slice(0, -1) + '\u0001')
    // Single uppercase initial followed by dot (e.g. "A. Allgemeine Bestimmungen")
    .replace(/(?:^|\s)([A-Z])\.(?=\s)/g, ' $1\u0001');

  // Split on . ! ? ; (followed by whitespace/end) or newlines between paragraphs
  const parts = safe
    .split(/(?:[.!?]+(?:\s+|$)|\n{1,})/)
    .map(s => s.replace(/\u0001/g, '.').trim())
    .filter(s => {
      // Keep segments with at least 3 alphabetic words
      const ws = s.match(/[\p{L}]{2,}/gu);
      return ws && ws.length >= 3;
    });
  return parts;
}

export function extractWords(sentences) {
  const words = [];
  for (const s of sentences) {
    const ms = s.match(/[\p{L}]+(?:[-'’][\p{L}]+)*/gu);
    if (ms) for (const w of ms) words.push(w);
  }
  return words;
}

// Fast heuristic syllable counters calibrated for DE, FR, IT
function countSyllables(word, lang) {
  const w = word.toLowerCase().replace(/[^a-zäöüßéèêëàâîïôùûçìò]/g, '');
  if (!w) return 0;
  if (w.length <= 3) return 1;

  if (lang === 'de') {
    // Count vowel groups; diphthongs ei, ie, au, eu, äu, ai, oi, ui count as 1
    let s = w
      .replace(/(?:sch|ch|ck|ph|th)/g, 'c')
      .replace(/(?:ei|ie|au|eu|äu|ai|oi|ui|aa|ee|oo)/g, 'a');
    const groups = s.match(/[aeiouyäöü]+/g);
    let n = groups ? groups.length : 1;
    // Common German split: -ion, -iät, -uer, -eu- in hiatus handled slightly
    if (/(?:tion|sion)$/.test(w) && n > 1) n += 0; // "ti-on" vs "tion" — keep 1 for standard German speech
    return Math.max(1, n);
  }

  if (lang === 'fr') {
    let s = w.replace(/qu/g, 'k').replace(/gu(?=[eiéèê])/g, 'g');
    // Remove silent trailing -e / -es / -ent (verb ending heuristic for words > 4)
    s = s.replace(/es$/, '').replace(/e$/, '');
    if (s.length >= 4) s = s.replace(/([^aeiouyéèêëàâîïôùû])ent$/, '$1');
    const groups = s.match(/[aeiouyéèêëàâîïôùû]+/g);
    return Math.max(1, groups ? groups.length : 1);
  }

  // Italian (used only as fallback; Gulpease is our primary IT metric!)
  const groups = w.match(/[aeiouàèéìòù]+/g);
  return Math.max(1, groups ? groups.length : 1);
}

const CONDITIONAL_RE = {
  de: /\b(?:sofern|soweit|ausser|vorbehalten|sobald|falls|wenn|es sei denn|unter vorbehalt|vorbehältlich|abweichend|ausgenommen)\b/gi,
  fr: /\b(?:pour autant|dans la mesure|sauf|sous réserve|si |à moins|lorsque|lorsqu['’]|pourvu que|en dérogation|excepté|à l['’]exception)\b/gi,
  it: /\b(?:sempre che|sempreché|nella misura|salvo|fatto salvo|fatta salva|fatti salvi|se |a meno che|qualora|purché|in deroga|eccetto)\b/gi,
};

export function scoreText(rawText, lang) {
  const cleaned = cleanLegalText(rawText);
  const sentences = splitSentences(cleaned);
  const words = extractWords(sentences);
  const nSent = sentences.length;
  const nWords = words.length;

  if (nWords < 20 || nSent < 1) return null;

  let longWords = 0; // > 6 letters (for LIX & WSTF)
  let totalLetters = 0;
  let totalSyll = 0;
  let monoSyll = 0;
  let polySyll = 0; // >= 3 syllables

  for (const w of words) {
    const lettersOnly = w.replace(/[-'’]/g, '');
    const len = lettersOnly.length;
    totalLetters += len;
    if (len > 6) longWords++;
    if (lang === 'de' || lang === 'fr') {
      const syl = countSyllables(lettersOnly, lang);
      totalSyll += syl;
      if (syl === 1) monoSyll++;
      if (syl >= 3) polySyll++;
    }
  }

  const asl = nWords / nSent; // avg sentence length
  const lwPct = (100 * longWords) / nWords;
  const lix = asl + lwPct;

  const condCount = (cleaned.match(CONDITIONAL_RE[lang] || CONDITIONAL_RE.de) || []).length;

  let native = null;
  let native2 = null; // secondary native metric (Amstad for DE)
  if (lang === 'de') {
    const ms = (100 * polySyll) / nWords;
    const iw = lwPct;
    const es = (100 * monoSyll) / nWords;
    // Wiener Sachtextformel 1 (Bamberger & Vanecek 1984)
    native = Math.max(4, Math.min(20, 0.1935 * ms + 0.1672 * asl + 0.1297 * iw - 0.0327 * es - 0.875));
    // Amstad Flesch DE (1978)
    const asw = totalSyll / nWords;
    native2 = Math.max(-50, Math.min(120, 180 - asl - 58.5 * asw));
  } else if (lang === 'fr') {
    // Kandel-Moles (1958)
    const asw = totalSyll / nWords;
    native = Math.max(-50, Math.min(120, 207 - 1.015 * asl - 73.6 * asw));
  } else if (lang === 'it') {
    // Gulpease (Lucisano & Piemontese 1988)
    native = Math.max(0, Math.min(100, 89 + (300 * nSent - 10 * totalLetters) / nWords));
  }

  const r1 = x => Math.round(x * 10) / 10;
  const r2 = x => Math.round(x * 100) / 100;

  // Zipf everyday-language lexical rarity + cross-language content units per sentence
  const { map: zMap, floor: zFloor, memo: zMemo, partsMemo: pMemo } = loadZipf(lang);
  let contentN = 0;
  let contentUnits = 0;
  let rareN = 0;
  let zipfSum = 0;
  const rareCounts = new Map(); // normalized word -> { orig, count, z }

  for (const rawW of words) {
    // Split FR/IT hyphenated & elided forms (celle-ci, lorsqu'une, dev'essere, capital-actions)
    const pieces = (lang === 'fr' || lang === 'it') ? rawW.split(/['’\-]+/) : [rawW];
    for (const part of pieces) {
      let w = part.toLowerCase().replace(/[^a-zäöüßéèêëàâîïôùûçìò]/g, '');
      if (lang === 'de') w = w.replace(/ß/g, 'ss');
      if (lang === 'fr' && FR_ELIDE[w]) w = FR_ELIDE[w];
      if (lang === 'it' && IT_ELIDE[w]) w = IT_ELIDE[w];
      if (w.length < 4) continue;
      const rawZ = zMap.has(w) ? zMap.get(w) : zFloor;
      // Skip ultra-common function words (Zipf >= 5.6) from content-word average
      if (rawZ >= 5.6) continue;
      const z = lang === 'de' ? deCompoundZipf(w, zMap, zFloor, zMemo) : rawZ;
      contentN++;
      contentUnits += lang === 'de' ? deCompoundParts(w, zMap, pMemo).n : 1;
      zipfSum += z;
      if (z < 3.0) {
        rareN++;
        if (w.length >= 6 && z < 2.8) {
          const prev = rareCounts.get(w);
          if (prev) prev.count++;
          else rareCounts.set(w, { orig: part, count: 1, z });
        }
      }
    }
  }

  const rarePct = contentN >= 10 ? r1((100 * rareN) / contentN) : null;
  const meanZipf = contentN >= 10 ? r2(zipfSum / contentN) : null;
  // Top 5 signature rare words (most frequent within the act among Zipf < 2.8, tie-break by rarest Zipf then length)
  const topRare = [...rareCounts.values()]
    .sort((a, b) => (b.count - a.count) || (a.z - b.z) || (b.orig.length - a.orig.length))
    .slice(0, 5)
    .map(x => x.orig)
    .join(', ');

  const condPer1k = contentUnits >= 10 ? r1((condCount * 1000) / contentUnits) : r1((condCount * 1000) / nWords);

  return {
    w: nWords,
    s: nSent,
    asl: r1(asl),
    lw: r1(lwPct),
    lix: r1(lix),
    nat: native !== null ? r1(native) : null,
    nat2: native2 !== null ? r1(native2) : null,
    cpk: condPer1k,
    r: rarePct,
    z: meanZipf,
    rw: topRare,
    cu: r1(contentUnits / nSent),
  };
}

export function classifyType(title) {
  const t = (title || '').toLowerCase();
  if (/\b(?:bundesverfassung|verfassung|constitution|costituzione)\b/.test(t)) return 'constitution';
  if (/\b(?:konkordat|vereinbarung|staatsvertrag|interkantonale|concordat|convention intercantonale|accord intercantonal|concordato|convenzione)\b/.test(t)) return 'concordat';
  if (/\b(?:reglement|règlement|regolamento|geschäftsordnung|hausordnung)\b/.test(t)) return 'regulation';
  if (/\b(?:verordnung|vollziehungsverordnung|ausführungsverordnung|ordonnance|ordinanza)\b/.test(t)) return 'ordinance';
  if (/\b(?:gesetz|bundesgesetz|einführungsgesetz|gesetzbuch|strafgesetz|zivilgesetz|obligationenrecht|loi|code |legge|codice)\b/.test(t)) return 'law';
  if (/\b(?:dekret|beschluss|bundesbeschluss|ratsbeschluss|regierungsratsbeschluss|arrêté|décret|decreto|risoluzione|tarif|tariffa|weisung|richtlinie|directive|direttiva)\b/.test(t)) return 'decree';
  return 'other';
}

export function classifyDomain(sr) {
  const m = String(sr || '').trim().match(/^([1-9])/);
  return m ? Number(m[1]) : 0;
}

export function extractYearFromTitle(title) {
  const t = title || '';
  // Look for "vom 18. Dezember 1998" / "du 18 décembre 1998" / "del 18 dicembre 1998" / "v. 18.12.1998"
  const m = t.match(/\b(?:vom|du|del|dello|della|dell['’]|v\.)\s+\d{1,2}(?:er|°)?\.?\s*(?:[a-zäöüéèêàìò]+\.?|\d{1,2}\.)\s*(1[789]\d{2}|20[0-2]\d)\b/i);
  if (m) return Number(m[1]);
  const m2 = t.match(/\b(18\d{2}|19\d{2}|20[0-2]\d)\b/);
  return m2 ? Number(m2[1]) : null;
}
