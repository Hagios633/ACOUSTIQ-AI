import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../src/admin/supabase.js", import.meta.url), "utf8");

test("auth uses tab-scoped session storage and a tab-specific channel key", () => {
  assert.match(source, /storage:\s*window\.sessionStorage/);
  assert.match(source, /storageKey:\s*`acoustiq\.auth\.v1\.\$\{tabKey\}`/);
  assert.match(source, /crypto\.randomUUID\(\)/);
  assert.match(source, /window\.sessionStorage\.setItem\(tabKeyName, tabKey\)/);
  assert.match(source, /persistSession:\s*true/);
  assert.match(source, /autoRefreshToken:\s*true/);
  assert.match(source, /detectSessionInUrl:\s*true/);
  assert.doesNotMatch(source, /localStorage\./);
});
