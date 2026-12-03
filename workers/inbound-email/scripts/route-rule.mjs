#!/usr/bin/env node
// Point one Email Routing address at the Worker, or back to the Gmail inbox.
//
//   node workers/inbound-email/scripts/route-rule.mjs <address> <worker|gmail>
//
// Reads the Cloudflare API token from ~/.cf-token-dollup (never printed, never stored here).
// Only the action of the existing rule for <address> changes; its name and matcher stay.
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const BASE = "https://api.cloudflare.com/client/v4";
const ZONE_NAME = "dollupboutique.com";
const WORKER = "dollup-inbound-email";
const GMAIL = "dollup230@gmail.com";

const describe = (rule) =>
  rule.actions.map((a) => `${a.type}:${(a.value || []).join(",")}`).join(";");

export async function route(address, target) {
  if (!address || !["worker", "gmail"].includes(target)) {
    throw new Error("usage: route-rule.mjs <address> <worker|gmail>");
  }
  const token = readFileSync(join(homedir(), ".cf-token-dollup"), "utf8").trim();
  const api = async (path, init = {}) => {
    const res = await fetch(BASE + path, {
      ...init,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    });
    const json = await res.json();
    if (!json.success) {
      throw new Error(`${init.method || "GET"} ${path} failed: ${JSON.stringify(json.errors)}`);
    }
    return json.result;
  };

  const zones = await api(`/zones?name=${ZONE_NAME}`);
  if (!zones.length) throw new Error(`zone ${ZONE_NAME} not found`);
  const zone = zones[0].id;

  const want = address.trim().toLowerCase();
  const rules = await api(`/zones/${zone}/email/routing/rules`);
  const matches = rules.filter((r) =>
    r.matchers.some((m) => m.type === "literal" && m.field === "to" && String(m.value).toLowerCase() === want),
  );
  if (matches.length !== 1) {
    throw new Error(`expected exactly 1 rule for ${address}, found ${matches.length}; nothing changed`);
  }
  const rule = matches[0];
  const before = describe(rule);

  const action = target === "worker" ? { type: "worker", value: [WORKER] } : { type: "forward", value: [GMAIL] };
  const body = { name: rule.name, enabled: true, matchers: rule.matchers, actions: [action] };
  if (typeof rule.priority === "number") body.priority = rule.priority;
  await api(`/zones/${zone}/email/routing/rules/${rule.tag || rule.id}`, {
    method: "PUT",
    body: JSON.stringify(body),
  });

  const after = (await api(`/zones/${zone}/email/routing/rules`)).find((r) => (r.tag || r.id) === (rule.tag || rule.id));
  const now = after ? describe(after) : "(rule missing!)";
  console.log(`${address}: ${before} -> ${now} (enabled=${after ? after.enabled : "?"})`);
  const ok = after && after.enabled && after.actions.length === 1 && after.actions[0].type === action.type &&
    (after.actions[0].value || [])[0] === action.value[0];
  if (!ok) throw new Error("rule did not end up as requested; check the dashboard now");
  return now;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  route(process.argv[2], process.argv[3]).catch((e) => {
    console.error(`FAILED: ${e.message}`);
    process.exit(1);
  });
}
