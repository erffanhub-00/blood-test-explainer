![Blood Test](assets/banner-jellykit.svg)

# Blood Test Explainer

> [فارسی](README_fa.md)

Upload a lab sheet (PDF or photo) and get each result explained in simple Persian — using only the numbers printed on that sheet. No diagnosis, no treatment advice.

🌐 **Live demo:** [blood-test-explainer.erffanhub.workers.dev](https://blood-test-explainer.erffanhub.workers.dev)

> These explanations are for general information only and do not replace a doctor's opinion.

## Features

- **Every lab panel:** hematology, liver, kidney, lipids, diabetes, thyroid, iron, hormones, inflammation and coagulation — each with its own Persian explanation from a built-in dictionary; for a test not in the dictionary, the model only supplies a one-sentence definition.
- **Expandable explanation per test:** first what the test is, then your value against the sheet's range, plus the deviation amount when out of range. Normal tests start collapsed, out-of-range and unknown ones start open.
- **Grouped by the sheet's own panels**, with a summary of four separate counts: total / in range / out of range / no range.
- **Fully responsive:** single column on mobile, no overflow, tap targets at least 44px; print stylesheet included.
- **Sample sheet button** to see the output without uploading a file.

## How it works

### 1. Text PDF: zero AI calls

The PDF text layer is extracted in the Worker with `unpdf` and the table is parsed by code. A complete table costs **zero AI calls**. Scanned PDFs (no text layer) are read with `AI.toMarkdown`; if the text is still unreadable you get a clear error asking for a clear photo instead.

### 2. Photo: multi-strategy pipeline with a stage manager

Photos go through several strategies until the reference ranges are read. Stage management lives in `src/pipeline.ts` — stages are data, not scattered `if`s:

| Round | Stage | Cost |
|---|---|---|
| 1 | Full extraction + range-column-only (parallel) | 2 calls |
| 2 | One section at a time + deterministic re-read at temperature 0 (parallel) | up to 3 calls |
| 3 | Alternate vision model + table transcription (parallel) | up to 3 calls |
| 4 | Jimp-enhanced image (JPEG/PNG only) | 1 call |

- **Quality score after each round:** if 95% of values and 90% of ranges are read, it stops and returns the answer. It only continues when there is still room to improve.
- **120-second time budget and 8-call cap** per request; when time runs low, the best result so far is returned.
- **50-second cap per call** — a stuck call is skipped and the pipeline continues with the rest.
- **Real progress:** the server streams the current stage (NDJSON) and the page shows the stage and elapsed seconds; no fake percentages.
- Each stage only fills missing ranges/units; **values are never overwritten**.
- Photos are pre-processed in the browser before upload (up to 2400px, mild contrast) and enhanced again on the server with Jimp (contrast, greyscale, sharpen).

### 3. The model only extracts

The model (`@cf/meta/llama-4-scout-17b-16e-instruct`, `guided_json`) returns only: name, abbreviation, value, unit, reference range and (only for unknown tests) a one-sentence definition. Its JSON is validated with Zod. Verified fallback models in the Workers AI catalog: `@cf/meta/llama-3.2-11b-vision-instruct` and `@cf/mistralai/mistral-small-3.1-24b-instruct`.

### 4. Everything else is deterministic code, not the model

- Persian/Arabic digits are normalized to Latin.
- Every value and range must appear verbatim in the source text, otherwise it becomes "unreadable".
- The status (in range / above / below / unknown) is computed in code by comparing the number with the range.
- The explanation sentence is built from a fixed template using that same validated status — the model's free sentence is never used.
- Each test's explanation comes from the built-in dictionary first, then the model's definition, and only last the generic sentence.

### Notes

- On many sheets the differential count (Neutrophil, Lymphocyte, Monocyte, Eosinophil) has no reference range; those show as "unknown" with "no range on the sheet", never a guessed comparison.
- The range is only the one printed on the sheet; when a sheet has no range, nothing is invented.

## Run

```bash
npm install
npm run dev        # wrangler dev — http://localhost:8787
npm run typecheck
npm test
```

## Deploy

```bash
npx wrangler login
npm ci             # after any pull that adds a dependency
npm run deploy
```

The Workers AI binding (`AI`) is declared in `wrangler.toml`. Static files are served from `public/`.


## Security

Uploads are magic-byte checked (extension/MIME must agree), image
dimensions and PDF page/text size are capped before any decoder runs,
and `POST /api/analyze` is rate-limited in the Worker (per-IP token
bucket). That bucket is isolate-local, so it is only a speed bump:
the operator should also add a Cloudflare Rate Limiting rule on
`POST /api/analyze` (e.g. 5 requests / 10 min / IP). See
[SECURITY.md](SECURITY.md).

## Privacy

- Files are used only for processing and are never stored permanently.
- Patient name, national ID, file number and date of birth are stripped from the summary.
- No file is published anywhere; the built-in sample (`sample.json`) is synthetic data.

## License

MIT — see [LICENSE](LICENSE).

---

## Me
[![Telegram](https://img.shields.io/badge/Telegram-erffan__hub-blue?style=for-the-badge&logo=telegram)](https://t.me/erffan_hub)
[![Twitter](https://img.shields.io/badge/Twitter-@Erffanhub__00-000000?style=for-the-badge&logo=x&logoColor=white)](https://x.com/Erffanhub_00)
[![Gist](https://img.shields.io/badge/Gist-Profile-000000?style=for-the-badge&logo=github)](https://gist.github.com/erffanhub-00)
[![Github](https://img.shields.io/badge/Github-Profile-000000?style=for-the-badge&logo=github)](https://github.com/erffanhub-00)
