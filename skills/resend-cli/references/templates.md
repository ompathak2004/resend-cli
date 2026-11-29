# templates

Detailed flag specifications for `resend templates` commands.

---

## templates list

| Flag | Type | Default | Description |
|------|------|---------|-------------|
| `--limit <n>` | number | 10 | Max results (1-100) |
| `--after <cursor>` | string | — | Forward pagination |
| `--before <cursor>` | string | — | Backward pagination |

---

## templates create

| Flag | Type | Required | Description |
|------|------|----------|-------------|
| `--name <name>` | string | Yes | Template name |
| `--html <html>` | string | One of html/html-file/react-email | HTML body with `{{{VAR_NAME}}}` placeholders |
| `--html-file <path>` | string | One of html/html-file/react-email | Path to HTML file (use `"-"` for stdin) |
| `--react-email <path>` | string | One of html/html-file/react-email | Path to React Email template (.tsx) — bundles and renders to HTML |
| `--subject <subject>` | string | No | Email subject |
| `--text <text>` | string | No | Plain-text body |
| `--text-file <path>` | string | No | Path to plain-text file (use `"-"` for stdin) |
| `--from <address>` | string | No | Sender address |
| `--reply-to <address>` | string | No | Reply-to address |
| `--alias <alias>` | string | No | Lookup alias |
| `--var <var...>` | string[] | No | Variables: `KEY:type` or `KEY:type:fallback` |

Variable types: `string`, `number`

---

## templates generate

Generates a template from a prompt with AI (Cerebras `gpt-oss-120b`) and creates it as a **draft**. Never publishes, never sends. Needs `CEREBRAS_API_KEY` in the environment; needs a Resend key unless `--no-create`.

**Argument:** `[prompt]` — What the email is for, up to 4000 characters (`-` reads stdin). Required in non-interactive mode, except with `--refine` plus a theme flag.

| Flag | Type | Required | Description |
|------|------|----------|-------------|
| `--url <url>` | string | No | Website to read the brand kit from (`acme.com` becomes `https://acme.com/`) |
| `--type <type>` | string | No | One of 19 email types, e.g. `password_reset`, `welcome`, `receipt`, `order_shipped`, `newsletter` |
| `--name <name>` | string | No | Template name (default: from the subject) |
| `--out <dir>` | string | No | Folder for the six files (default: `./emails/<slug>/`, then `<slug>-2` ...) |
| `--no-create` | boolean | No | Files only: no Resend template, no Resend key, no session for `--refine` |
| `--open` | boolean | No | Open the created template in the dashboard |
| `--refine <template-id>` | string | No | Change a template this command created on this machine (UUID only, no alias) |
| `--brand-color <hex>` | string | No | Primary colour, `RGB` or `RRGGBB`, with or without `#` |
| `--logo-url <url>` | string | No | Logo URL (`https` only) |
| `--font <name>` | string | No | Font from the allowlist, e.g. `Inter` |
| `--var <var...>` | string[] | No | `KEY:type` or `KEY:type:fallback`; a key not used in the email is not sent |
| `--no-cache` | boolean | No | Skip cached brand kits and model results |
| `--refresh-brand` | boolean | No | Read the website again; needs `--url` or `--refine` |
| `--reasoning-effort <level>` | string | No | `low` (default) or `medium` |
| `--yes` | boolean | No | Skip confirmations; neutral theme if the brand cannot be read; accept links to other hosts; replace dashboard edits on `--refine` |

Conflicts: `--no-create` with `--open`; `--refine` with `--url`, `--type`, or `--var`.

Files: `template.tsx`, `template.html`, `template.txt`, `ast.json`, `brand-kit.json`, `report.json`. They are written before the Resend call. `--refine` copies an existing `template.tsx` to `template.prev.tsx` first.

`--refine` sends a small patch to the model, so other blocks stay the same. With only `--brand-color`, `--logo-url`, `--font`, or `--refresh-brand` (no prompt) it renders again with no model call. It calls `templates update`, never `publish`. If the change cannot be made, the email stays the same and the output has the warning `refine_no_change` (the model made no change) or `refine_rejected` (the change did not pass the checks), with the reason.

**Output:**
```json
{"object":"template","id":"<template-id>","created":true,"status":"draft","name":"<name>","type":"<email-type>","subject":"...","preheader":"...","url":"https://resend.com/templates/<template-id>","out_dir":"<dir>","files":{"tsx":"...","html":"...","text":"...","ast":"...","brand_kit":"...","report":"..."},"variables":[{"key":"reset_url","type":"string"}],"brand":{"source":"https://acme.com/","name":"Acme","primary":"#0A5FFF","font":"Inter","logo_url":"...","low_confidence_fields":[]},"checks":{"errors":0,"warnings":1},"warnings":[{"code":"...","message":"..."}],"usage":{"model":"gpt-oss-120b","model_calls":2,"repair_rounds":0,"input_tokens":3900,"cached_input_tokens":0,"output_tokens":1450,"duration_ms":4200},"cost_estimate":{"currency":"USD","amount":0.0025,"basis":"list price, estimate"},"cache":{"fetch":"miss","brand_kit":"miss","plan":"miss","write":"miss"}}
```

With `--no-create`: `id`, `status`, and `url` are `null`, `created` is `false`. With `--refine`: `created` is `false` and `status` is the remote status (`null` with `--no-create`).

---

## templates get

**Argument:** `<id|alias>` — Template ID or alias

---

## templates update

**Argument:** `<id|alias>` — Template ID or alias

Same optional flags as `create` (including `--react-email`, `--text-file`, and `--html-file` with stdin support). At least one required.

---

## templates publish

**Argument:** `<id|alias>` — Promotes draft to published.

---

## templates duplicate

**Argument:** `<id|alias>` — Creates a copy as draft.

---

## templates delete

**Argument:** `<id|alias>`

| Flag | Type | Required | Description |
|------|------|----------|-------------|
| `--yes` | boolean | Yes (non-interactive) | Skip confirmation |

---

## templates open

Open a template (or the templates list) in the Resend dashboard.

**Argument:** `[id|alias]` — Template ID or alias (omit to open the list)
