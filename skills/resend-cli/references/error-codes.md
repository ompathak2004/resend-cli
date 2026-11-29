# Error Codes

All errors exit with code `1` and output JSON to **stderr**:

```json
{"error":{"message":"Human-readable description","code":"error_code"}}
```

## Authentication Errors

| Code | Cause | Resolution |
|------|-------|------------|
| `auth_error` | No API key found from any source | Set `RESEND_API_KEY` env or run `resend login` |
| `missing_key` | `login` called non-interactively without `--key` or `--web` | Run `resend login --web`, or pass `--key "$RESEND_API_KEY"` (from env/secret manager, never a literal) |
| `conflicting_flags` | `login` called with both `--web` and `--key` | Pass only one of them |
| `oauth_error` | Browser login failed: the local callback did not start, the user denied access, no approval arrived within 5 minutes, or the token exchange failed | Read the message. After a timeout on a remote host, use `--key`, because the browser must run on the same machine. Otherwise run `resend login --web` again |
| `oauth_state_mismatch` | The browser callback did not match this login request | Run `resend login --web` again |
| `write_failed` | `login` could not save the credentials (keychain or file error) | Read the message, fix the storage problem, then run `login` again |
| `invalid_key_format` | API key does not start with `re_` | Use a valid Resend API key starting with `re_` |
| `validation_failed` | Resend API rejected the key during login | Verify the key exists and is active at resend.com/api-keys |

## Email Errors

| Code | Cause | Resolution |
|------|-------|------------|
| `missing_body` | None of `--text`, `--html`, `--html-file`, or `--react-email` provided | Provide at least one body flag |
| `react_email_build_error` | Failed to bundle a React Email `.tsx` template with esbuild | Check the template compiles; ensure `react` and one of `react-email` (6.0+), `@react-email/components` (5.x), or `@react-email/render` are installed in the project |
| `react_email_render_error` | Bundled template failed during `render()` | Check the component exports a default function and renders valid React Email markup |
| `file_read_error` | Could not read file from a `--file`/`--html-file`/`--text-file` path | Check file path exists and is readable |
| `send_error` | Resend API rejected the send request | Check from address is on a verified domain; check recipient is valid |

## Contact Import Errors

| Code | Cause | Resolution |
|------|-------|------------|
| `missing_file` | `contacts imports create` called non-interactively without `--file` | Pass `--file <path>` to the CSV to import |
| `invalid_column_map` | `--column-map` is not valid JSON, or is not an object | Pass a JSON object mapping contact fields to CSV headers, e.g. `{"email":"Email"}` |
| `invalid_topics` | `--topics` is not valid JSON, or is not an array | Pass a JSON array of `{id, subscription}` objects |
| `create_error` | Resend API rejected the import (e.g. CSV missing the required `email` column, or file over 100MB) | Ensure the CSV has an `email` column (or map it with `--column-map`) and is under 100MB |

## Domain Errors

| Code | Cause | Resolution |
|------|-------|------------|
| `domain_error` | Domain creation, verification, or update failed | Check domain name is valid; check DNS records are configured |

## Template Generation Errors

Codes of `templates generate`. `validation_failed` here is not the login code of the same name.

| Code | Cause | Resolution |
|------|-------|------------|
| `missing_prompt` | No prompt in non-interactive mode, or an empty prompt | Pass the prompt as the first argument, or `-` to read stdin |
| `prompt_too_long` | Prompt over 4000 characters | Shorten it |
| `invalid_options` | A flag value is not valid (`--type`, `--font`, `--brand-color`, `--var`, `--reasoning-effort`, `--name`, `--out` is a file, `--refine` is not a UUID), a flag pair conflicts (`--no-create` with `--open`; `--refine` with `--url`, `--type`, or `--var`), `--refresh-brand` has no `--url` or `--refine`, or `RESEND_AI_FIXTURES` is not `record` or `replay` | Read the message and correct the flags |
| `stdin_read_error` | The prompt is `-` and no input was piped | Pipe the prompt into the command |
| `invalid_url` | `--url` or `--logo-url` does not parse, has a user name, or (`--logo-url`) is not `https` | Pass a full address such as `https://acme.com` |
| `missing_ai_key` | `CEREBRAS_API_KEY` is not set | Create a key at https://cloud.cerebras.ai and export `CEREBRAS_API_KEY`; never pass it as a flag |
| `auth_error` | No Resend API key and no `--no-create` | Set `RESEND_API_KEY` or run `resend login`, or pass `--no-create` for files only |
| `url_blocked` | The URL or a redirect is not public `https` | Use the public `https` address |
| `url_fetch_error` | DNS, TLS, timeout, or HTTP error on the page | Check the address, or pass `--brand-color` or `--yes` |
| `robots_disallowed` | robots.txt does not allow the fetch | Pass `--brand-color`, or `--yes` for a neutral theme |
| `bot_wall` | The site returned a bot check page | Pass `--brand-color`, or `--yes` for a neutral theme |
| `brand_low_confidence` | The brand could not be read reliably | Pass `--brand-color`, or `--yes` for a neutral theme |
| `ai_auth_error` | Cerebras rejected the key | Check the key at https://cloud.cerebras.ai |
| `ai_quota_error` | The Cerebras account has no credits | Add credits, then run again |
| `ai_rate_limited` | Cerebras rate limit after retries | Wait one minute and run again; finished steps are cached |
| `ai_unavailable` | Cerebras server or network error | Run again later |
| `ai_timeout` | No model answer in time | Run again |
| `ai_invalid_output` | The model output did not match the schema | Run again; shorten the prompt or pass `--type` |
| `validation_failed` | Errors remain after the repair rounds (at most 2); no template is created, and `--refine` does not update the template | Read `<out>/report.json`, then change the prompt |
| `react_email_render_error` | The email could not be rendered | Read `<out>/report.json` and report a bug |
| `confirmation_required` | The email links to another host than the brand, or (`--refine`) the template changed in the dashboard | Check the link or the dashboard changes, then pass `--yes` |
| `session_not_found` | No local session for `--refine` (other machine, other config folder, expired after 90 days, or a `--no-create` run) | Use `resend templates update <id>` or the dashboard editor |
| `session_conflict` | Another run refined the same template at the same time; its change was saved first | Run the refine again |
| `file_write_error` | A folder or file could not be written | Fix the path or the permissions |
| `create_error` | Resend rejected the create; the files are kept | Run the same command again; the cache gives the same email with no model call |
| `update_error` | Resend rejected the read or the update during `--refine` | Read the message, then run again |
| `cancelled` | Ctrl+C during the run (exit code 130) | Run the command again |

## General Errors

| Code | Cause | Resolution |
|------|-------|------------|
| `unexpected_error` | Unhandled exception | Check CLI version with `resend update`; report at github.com/resend/resend-cli/issues |
| `unknown` | Error without a specific code | Inspect the `message` field for details |

## Troubleshooting

### "No API key found" in CI
Ensure `RESEND_API_KEY` is set in the environment. The CLI does not prompt in non-TTY mode.

### "Missing required flags" errors
In non-interactive mode (CI, piped, agent), ALL required flags must be provided. The CLI will not prompt.

### Deletion commands fail without `--yes`
All `delete`/`rm` subcommands require `--yes` in non-interactive mode to prevent accidental deletion.

### API rate limits
The Resend API has rate limits. If you hit them, the error message will indicate rate limiting. Add delays between batch operations.

### Scheduled email errors
`--scheduled-at` must be a valid ISO 8601 datetime. The scheduled time must be in the future.
