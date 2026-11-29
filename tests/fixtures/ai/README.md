# Recorded model responses

SYNTHETIC: no Cerebras key existed when these files were made. No real model
call was made.

- `plan-3c2422d5a6144e0a.json`: M1 test fixture for `tests/engine/model`.
- `plan-4891ab6cbad944ea.json`, `write-0318c4e7fbda7658.json`: example 10 of
  blueprint 2.4.8 (`"Password reset email" --url https://example.com`). They
  were written by the real record path (`RESEND_AI_FIXTURES=record`) over a
  stubbed `fetch` that returns hand-written answers. The `model` field says
  `synthetic:gpt-oss-120b`. The brand comes from the hand-written page in
  `sites/example-com/`, not from the live site.
- `plan-7fa85f5c9e224b05.json`, `write-ead4136668692ed2.json`: the offline help
  example (`"Password reset email" --brand-color 0A5FFF --no-create`), made the
  same way. It needs no website and no network.

Record them again (after a `PROMPT_VERSION` bump or a prompt change):

```sh
RECORD_AI_FIXTURES=1 pnpm vitest run tests/commands/templates/generate.acceptance.test.ts -t record
```

With a real key, record real answers with `RESEND_AI_FIXTURES=record` and
`CEREBRAS_API_KEY`, and replace these files.
