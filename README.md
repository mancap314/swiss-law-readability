# Swiss Law Readability

Interactive dashboard measuring the empirical readability and complexity of Swiss federal and cantonal legislation in **German (DE)**, **French (FR)**, and **Italian (IT)**.

## Features
- **Cross-language & language-native metrics** for every scored act:
  - **LIX** (Björnsson, 1968) — language-independent, used for cross-canton & cross-language comparisons.
  - **DE:** Wiener Sachtextformel 1 (`WSTF 1`) + Amstad Flesch DE.
  - **FR:** Kandel–Moles.
  - **IT:** Gulpease (letter-based, Lucisano & Piemontese, 1988).
  - Plus **content units per sentence** (cross-language sentence density dropping function words and splitting DE compounds into 1–3 parts), average sentence length (`ASL`), long-word share (`> 6` chars), conditional/exception density per 1,000 words, and **lexical rarity** (Zipf frequency computed from **Swiss-specific corpora for every language**: Leipzig Corpora Collection `deu-ch_web-public_2019_300K`, `fra-ch_web_2015_300K`, `ita-ch_web_2015_100K`, CC BY 4.0, with dictionary-based **German compound splitting** `max(whole, min(parts))`).
- **Interactive 26-canton choropleth map** + Federal (`CH`) card.
- **Historical evolution chart** by enactment year (5-year / decade buckets, median + p25–p75 band).
- **Reactive filters** by jurisdiction, language, legal domain (SR 1–9), text type, and metric (all selected by default).
- **Client-side fuzzy search** (typo- and accent-tolerant) across all indexed laws.

## Local Preview
```bash
npx serve docs
```
*(Or serve `docs/` with any static HTTP server, e.g. GitHub Pages from `main:/docs`.)*

## Rebuild Pipeline
```bash
node scripts/01_score_federal.mjs
node scripts/02_score_cantons.mjs
node scripts/03_build_data.mjs
```

## License
MIT
