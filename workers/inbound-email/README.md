# dollup-inbound-email

Cloudflare Email Worker on `hello@dollupboutique.com`.

1. Forwards every message to the shop Gmail first (never skipped or delayed).
2. POSTs the raw MIME to `POST /hooks/inbound-email` on the backend.
3. If the backend is down (401, 404, 429, 5xx, timeout, network; 404 only comes from infrastructure such as a rollback image without the route or a proxy mid-deploy), retries 3 times, then keeps the email in KV (`PENDING`, 7 days). A cron every 10 minutes replays up to 25 queued emails.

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

Then point the `hello@dollupboutique.com` Email Routing rule at this Worker:

```
node workers/inbound-email/scripts/switch-hello.mjs
```

`scripts/route-rule.mjs <address> <worker|gmail>` does the same for any one address (it was proven on `inbox-test@`). All three scripts read the token from `~/.cf-token-dollup`, change only the rule's action, and re-read the rule to confirm.

## Watch it live

```
npx --yes wrangler@4.135.0 tail dollup-inbound-email
```

## Test locally

```
node --test "workers/inbound-email/test/*.test.mjs"
```

## Rollback

Put the `hello@` routing rule back to "forward to dollup230@gmail.com". The Worker can stay deployed, it is just no longer called.

Fastest, from the backend repo root:

```
node workers/inbound-email/scripts/rollback-hello.mjs
```

Without the script, the same through the Cloudflare REST API (Email Routing rules endpoint). Steps (the token is read from `~/.cf-token-dollup` into a shell variable, never written here).

PowerShell 5.1:

```powershell
$tok  = (Get-Content "$HOME\.cf-token-dollup" -Raw).Trim()
$h    = @{ Authorization = "Bearer $tok" }
$base = "https://api.cloudflare.com/client/v4"
$zone = (Invoke-RestMethod -Headers $h -Uri "$base/zones?name=dollupboutique.com").result[0].id
$rule = (Invoke-RestMethod -Headers $h -Uri "$base/zones/$zone/email/routing/rules").result |
  Where-Object { $_.matchers | Where-Object { $_.field -eq "to" -and $_.value -eq "hello@dollupboutique.com" } }
$body = '{"actions":[{"type":"forward","value":["dollup230@gmail.com"]}],"matchers":[{"type":"literal","field":"to","value":"hello@dollupboutique.com"}],"enabled":true,"name":"hello@ to Gmail"}'
Invoke-RestMethod -Method Put -Headers $h -ContentType 'application/json' -Body $body -Uri "$base/zones/$zone/email/routing/rules/$($rule.id)"
```

bash:

```bash
TOK=$(tr -d '[:space:]' < ~/.cf-token-dollup)
BASE=https://api.cloudflare.com/client/v4
ZONE=$(curl -s -H "Authorization: Bearer $TOK" "$BASE/zones?name=dollupboutique.com" | node -pe 'JSON.parse(require("fs").readFileSync(0)).result[0].id')
# find the rule whose matcher is to = hello@dollupboutique.com
curl -s -H "Authorization: Bearer $TOK" "$BASE/zones/$ZONE/email/routing/rules" \
  | node -pe 'JSON.parse(require("fs").readFileSync(0)).result.filter(r=>r.matchers.some(m=>m.field==="to"&&m.value==="hello@dollupboutique.com")).map(r=>r.id).join(" ")'
RULE=<rule id printed above>
curl -s -X PUT -H "Authorization: Bearer $TOK" -H "Content-Type: application/json" \
  -d '{"actions":[{"type":"forward","value":["dollup230@gmail.com"]}],"matchers":[{"type":"literal","field":"to","value":"hello@dollupboutique.com"}],"enabled":true,"name":"hello@ to Gmail"}' \
  "$BASE/zones/$ZONE/email/routing/rules/$RULE"
```

No tokens or secrets are stored in this repo.
