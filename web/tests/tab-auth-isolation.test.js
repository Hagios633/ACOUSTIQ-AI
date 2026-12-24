import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../src/admin/supabase.js", import.meta.url), "utf8");

test("auth stores its session in tab-scoped sessionStorage", () => {
  assert.match(source, /window\.sessionStorage\.getItem\(sessionStorageKey\)/);
  assert.match(source, /window\.sessionStorage\.setItem\(sessionStorageKey, value\)/);
  assert.match(source, /window\.sessionStorage\.removeItem\(sessionStorageKey\)/);
  assert.match(source, /persistSession:\s*true/);
  assert.match(source, /autoRefreshToken:\s*true/);
  assert.match(source, /detectSessionInUrl:\s*true/);
  assert.doesNotMatch(source, /localStorage\./);
});

test("each document load gets a fresh auth broadcast channel key", () => {
  assert.match(source, /const tabChannelKey = `acoustiq\.auth\.channel\.v1\.\$\{crypto\.randomUUID\(\)\}`/);
  assert.match(source, /storageKey:\s*tabChannelKey/);
  assert.doesNotMatch(source, /sessionStorage\.getItem\([^)]*tab/i);
  assert.doesNotMatch(source, /sessionStorage\.setItem\([^)]*tab/i);
});

test("SDK storage adapter maps auth data to a stable per-tab session entry", () => {
  assert.match(source, /const sessionStorageKey = "acoustiq\.auth\.session\.v1"/);
  assert.match(source, /getItem:\s*\(\) => window\.sessionStorage\.getItem\(sessionStorageKey\)/);
  assert.match(source, /setItem:\s*\(_key, value\) => window\.sessionStorage\.setItem\(sessionStorageKey, value\)/);
  assert.match(source, /removeItem:\s*\(\) => window\.sessionStorage\.removeItem\(sessionStorageKey\)/);
});
