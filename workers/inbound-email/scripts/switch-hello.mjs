#!/usr/bin/env node
// hello@dollupboutique.com -> Worker dollup-inbound-email (Gmail still gets every email from the Worker).
import { route } from "./route-rule.mjs";

route("hello@dollupboutique.com", "worker").catch((e) => {
  console.error(`FAILED: ${e.message}`);
  process.exit(1);
});
