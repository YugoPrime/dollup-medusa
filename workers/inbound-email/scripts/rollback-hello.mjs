#!/usr/bin/env node
// ROLLBACK: hello@dollupboutique.com -> straight to the Gmail inbox again (the Worker is no longer called).
import { route } from "./route-rule.mjs";

route("hello@dollupboutique.com", "gmail").catch((e) => {
  console.error(`FAILED: ${e.message}`);
  process.exit(1);
});
