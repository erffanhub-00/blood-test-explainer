# Security Policy

## Supported versions

Only the latest code on `main` (the deployed Worker) is supported.
There are no maintained release branches.

## Reporting a vulnerability

Please report privately via GitHub Security Advisories:
<https://github.com/erffanhub-00/blood-test-explainer/security/advisories/new>

Do not open a public issue for a vulnerability, and do not include
real lab sheets or personal/medical data in a report — a synthetic
reproduction is enough. Expect an acknowledgement within a week.

## What this service does with uploads

- Files are processed in memory and never stored permanently.
- The model only extracts what is printed on the sheet; statuses and
  explanations are computed in code. No diagnosis, no treatment advice.
- Patient identifiers are scrubbed from model free-text before it is
  returned, but scrubbing is best-effort — do not upload a sheet you
  would not want processed by a third-party AI model.

## Abuse controls / operator notes

`POST /api/analyze` is unauthenticated and each request can cost up to
8 Workers AI calls. The Worker enforces an in-isolate per-IP token
bucket (5 requests / 10 min / IP, plus a global per-isolate cap,
`src/security.ts`), but isolate-local state is **not** a hard quota:
Cloudflare runs many isolates and recycles them.

The operator should also configure, in the Cloudflare dashboard for
the zone/Worker:

1. A **Rate Limiting rule** on `POST /api/analyze` (e.g. 5 requests
   per 10 minutes per IP, then block or managed-challenge).
2. Optionally **Turnstile** on the upload form if abuse continues.
3. A Workers AI usage alert / budget cap so quota exhaustion is
   noticed before it denies service to real users.

Deploy workflow: the reusable deploy workflow is pinned to a full
commit SHA and receives only named secrets (never `secrets: inherit`).
Bump the pin deliberately after reviewing `worker-auto-deploy`.
