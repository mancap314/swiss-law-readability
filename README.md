# Swiss Law Readability

**Live Dashboard:** https://mancap314.github.io/swiss-law-readability/

Empirical readability and linguistic complexity across **24,397** active Swiss federal and cantonal legislative texts (**17,588** unique acts) in **German (DE)**, **French (FR)**, and **Italian (IT)** — covering the Confederation (`CH`) and all **26 Swiss cantons**.

> **Part of a Swiss Legal Open-Data Suite:**  
> [Swiss Law Audit](https://mancap314.github.io/swiss-law-audit/) (572 Lean 4-verified defects) · [Swiss Law Verifier](https://mancap314.github.io/swiss-law-verifier/) (100% offline draft QA & readability tool)

---

## Key Empirical Findings (Active Acts ≥ 100 Words)

| Language | Acts | **LIX** | **CU / sent** | **Rare Words %** | **Mean Zipf** | **Cond / 1k CU** | Raw ASL (words) |
|---|---:|---:|---:|---:|---:|---:|---:|
| **German (DE)** | 12,321 | 56.8 | **9.0** | **5.8%** | 4.35 | **9.0** | 14.4 |
| **French (FR)** | 7,459 | 55.1 | **8.8** | **5.4%** | 4.51 | **9.4** | 18.9 |
| **Italian (IT)** | 3,052 | 59.2 | **9.0** | **4.3%** | 4.56 | **10.5** | 17.5 |

* **Overall complexity:** Swiss statutes sit around **LIX 55–59** (*difficult / technical prose* — comparable to ~7/10 on a scale from children's books to specialized academic papers).
* **No explosion over time:** Mean LIX has remained broadly stable across enactment decades (`1980s: 56.1`, `1990s: 56.1`, `2000s: 56.1`, `2010s: 56.8`, `2020s: 56.6`).
* **Federal vs. cantonal:** Federal legislation (`CH`, mean LIX `58.4`) is denser than almost every canton (second-hardest if ranked among cantons).
* **Cantonal spread:** Both the easiest (**Vaud / VD**, LIX `51.4`) and hardest (**Jura / JU**, LIX `59.4`) cantons are French-speaking.
* **Flagship federal benchmarks (DE):** Federal Constitution `SR 101` (LIX `52.7`) < Civil Code `SR 210` (`57.7`) ≈ Criminal Code `SR 311.0` (`57.7`) < Code of Obligations `SR 220` (`58.3`) < VAT Act `SR 641.20` (`60.1`) < Direct Federal Tax Act `SR 642.11` (`61.8`).

---

## Dashboard Features
* **8 deterministic metrics** (zero LLM, reproducible):
  * **LIX** (Björnsson, 1968) — cross-language readability combining sentence length and long-word share (`> 6` chars).
  * **Language-native metrics:** **Wiener Sachtextformel 1** (`WSTF 1`) + **Amstad Flesch** for DE; **Kandel–Moles** for FR; **Gulpease** for IT.
  * **Content Units / Sentence (`CU`)** — cross-language sentence density dropping function words and splitting German compounds (`Veranlagungsbehörde` = 2, matching `autorité de taxation` = 2).
  * **Rare Words % (Zipf < 3.0)** & **Mean Zipf** — lexical rarity measured against **Swiss-specific corpora for every language**.
  * **Conditionals / 1,000 content units** — exception/branching density (`sofern`, `ausser`, `vorbehalten`, `sauf`, `sous réserve`, `salvo`, `fatto salvo`).
  * **Raw Avg. Sentence Length (`ASL`)** & **Long Words % (`> 6` chars)**.
* **Interactive 26-canton choropleth map** + Federal (`CH`) badge.
* **Historical evolution chart** by enactment year (`5-yr` / `Decade`, median + p25–p75 band).
* **Reactive filters** (Jurisdiction, Language, Legal Domain SR 1–9, Text Type, Metric) — all selected by default.
* **Instant client-side fuzzy search** (typo- and accent-tolerant) across titles, abbreviations, and SR numbers, displaying each law's top 5 signature rare terms.
* **4-language interface (`EN | DE | FR | IT`)** and light/dark theme.

---

## Methodology & Caveats
1. **Swiss-specific frequency corpora:** Word rarity is computed from the **Leipzig Corpora Collection** (CC BY 4.0) Swiss web corpora — `deu-ch_web-public_2019_300K` (DE, with `ß → ss` normalization), `fra-ch_web_2015_300K` (FR), and `ita-ch_web_2015_100K` (IT) — so everyday Swiss terms (*Bundesrat*, *Kantone*, *cantonale*) are not flagged as rare.
2. **Cross-language normalization:** German compound nouns are recursively split against `deu-ch` (up to 3 parts with linking letters `-s/-es/-n/-en/-e`) with a conservative inflection-stem fallback (`-en/-er/-es/-em/-e/-s/-n`), and FR/IT hyphens/elisions are split and restored (`lorsqu’ → lorsque`, `dev’ → deve`). Raw `ASL` and `Long Words %` keep their textbook definitions and are best compared within a single language.
3. **Text cleaning:** Footnotes, tables, preambles, and `aufgehoben`/`abrogé`/`abrogato` markers are stripped; legal abbreviations (`Art.`, `Abs.`, `al.`, `cpv.`, `SR 311.0`, dates) are protected during sentence splitting. Acts under 100 words remain searchable but are excluded from averages.
4. **Important caveats:**
   * **Enactment-year grouping** reflects the *current consolidated text* of active acts (older statutes such as the 1907 ZGB incorporate later revisions).
   * **Linguistic complexity ≠ legal quality:** Short, vague clauses can score "easy" while precise, unambiguous rules score "harder."

---

## Local Preview & Rebuild

```bash
# Preview locally
node scripts/serve.mjs
# Open http://localhost:4173/

# Rebuild dataset from official portals (requires Swiss Leipzig freq files in data/freq/)
node scripts/01_score_federal.mjs
node scripts/02_score_cantons.mjs
node scripts/03_build_data.mjs
```

---

## Data Sources & Attribution
* **Federal law (`CH`):** [Fedlex](https://www.fedlex.admin.ch/) Akoma Ntoso XML (Swiss Federal Chancellery).
* **Cantonal law (26 cantons):** Official cantonal LexWork, SIL (`GE`, `NE`), BLV (`VD`), RLeggi (`TI`), and [LexFind](https://www.lexfind.ch/) (`JU`, `SZ`, `ZH`) portals.
* **Swiss word-frequency corpora:** [Leipzig Corpora Collection](https://wortschatz.uni-leipzig.de/) (`deu-ch_web-public_2019_300K`, `fra-ch_web_2015_300K`, `ita-ch_web_2015_100K`), licensed under **CC BY 4.0**.

## License
MIT — see [LICENSE](LICENSE).
