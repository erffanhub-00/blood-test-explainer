# Contributing

Thanks for helping improve Blood Test Explainer.

## Development

```bash
npm ci
npm run typecheck
npm test
npm run dev
```

Rules that must not change: explanations use only the numbers and reference ranges printed on the uploaded sheet; no diagnosis and no treatment advice; values are never overwritten by a later extraction stage.

Keep `README.md` (English) and `README_fa.md` (Persian) in sync, including the language-switch link at the top and the `## Me` block at the end.
