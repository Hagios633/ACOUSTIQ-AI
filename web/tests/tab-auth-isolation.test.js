import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../src/admin/supabase.js", import.meta.url), "utf8");

test("auth sessions and PKCE verifiers use separate tab-scoped sessionStorage entries", () => {
  assert.match(source, /const sessionStorageKey = "acoustiq\.auth\.session\.v1"/);
  assert.match(source, /const codeVerifierStorageKey = "acoustiq\.auth\.pkce\.v1"/);
  assert.match(source, /key\.endsWith\("-code-verifier"\)/);
  assert.match(source, /getItem:\s*\(key\) => window\.sessionStorage\.getItem\(storageKeyFor\(key\)\)/);
  assert.match(source, /setItem:\s*\(key, value\) => window\.sessionStorage\.setItem\(storageKeyFor\(key\), value\)/);
  assert.match(source, /removeItem:\s*\(key\) => window\.sessionStorage\.removeItem\(storageKeyFor\(key\)\)/);
  assert.match(source, /persistSession:\s*true/);
  assert.match(source, /autoRefreshToken:\s*true/);
  assert.match(source, /detectSessionInUrl:\s*true/);
  assert.doesNotMatch(source, /localStorage\./);
});

test("every document load gets a fresh Supabase broadcast channel key", () => {
  assert.match(source, /const tabChannelKey = `acoustiq\.auth\.channel\.v1\.\$\{crypto\.randomUUID\(\)\}`/);
  assert.match(source, /storageKey:\s*tabChannelKey/);
});
