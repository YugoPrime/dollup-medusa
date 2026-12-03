# dollup-inbound-email

Cloudflare Email Worker on `hello@dollupboutique.com`.

1. Forwards every message to the shop Gmail first (never skipped or delayed).
2. POSTs the raw MIME to `POST /hooks/inbound-email` on the backend.
3. If the backend is down (401, 429, 5xx, timeout, network), retries 3 times, then keeps the email in KV (`PENDING`, 7 days). A cron every 10 minutes replays up to 25 queued emails.

No parsing, no dependencies. Logs only status codes, sizes and counts, never addresses or content.

## Create the KV namespace

```
npx --yes wrangler@4.135.0 kv namespace create PENDING
```

Put the printed id in `wrangler.toml` (`[[kv_namespaces]] id`, currently 32 zeros).

## Set the secret (value comes in on stdin, never in the file or shell history)

Same value as the backend `INBOUND_EMAIL_SECRET`.

```
npx --yes wrangler@4.135.0 secret put INBOUND_EMAIL_SECRET --config workers/inbound-email/wrangler.toml
```

Paste the secret when prompted, or pipe it from a password manager.

## Deploy

From the backend repo root:

```
npx --yes wrangler@4.135.0 deploy --config workers/inbound-email/wrangler.toml
```

Then point the `hello@dollupboutique.com` Email Routing rule at this Worker (dashboard, or the REST API).

## Watch it live

```
npx --yes wrangler@4.135.0 tail dollup-inbound-email
```

## Test locally

```
node --test "workers/inbound-email/test/*.test.mjs"
```

## Rollback

Put the `hello@` routing rule back to "forward to dollup230@gmail.com" through the Cloudflare REST API (Email Routing rules endpoint). The Worker can stay deployed, it is just no longer called.

Ready-made scripts are kept in the order-emails worktree under `.superpowers/sdd/` (see the Task 15 notes there). Placeholder pointer: `<PATH-TO-ROLLBACK-SCRIPT, filled in at Task 15>`.

No tokens or secrets are stored in this repo.
