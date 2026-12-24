import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../src/admin/AdminGate.jsx", import.meta.url), "utf8");
const match = source.match(/const refreshRole = async \(\) => \{([\s\S]*?)\n  \};/);
assert.ok(match, "refreshRole implementation must exist");
const makeRefresh = new Function("authRevision", "activeUserId", "setLoading", "setAuthError", "setRole", "setUser", "supabase", "resolveUserRole", "return async () => {" + match[1] + "\n};");
function deferred() {
  let resolve, reject;
  const promise = new Promise((a,b) => { resolve=a; reject=b; });
  return {promise, resolve, reject};
}
function setup(getUser, resolveUserRole) {
  const authRevision={current:0}, activeUserId={current:"old"};
  const state={loading:false, error:"", role:"platform_owner", user:{id:"old"}};
  const refresh=makeRefresh(authRevision,activeUserId,v=>state.loading=v,v=>state.error=v,v=>state.role=v,v=>state.user=v,{auth:{getUser}},resolveUserRole);
  return {state,refresh,switchTo(id,role) {authRevision.current++;activeUserId.current=id;state.user=id?{id}:null;state.role=role;state.loading=false;state.error="";}};
}
test("refresh clears old role before resolving new account", async () => {
  const role=deferred();
  const h=setup(async()=>({data:{user:{id:"new"}}}),()=>role.promise);
  const p=h.refresh();
  assert.equal(h.state.role,null);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(h.state.user.id,"new");
  assert.equal(h.state.role,null);
  role.resolve("customer");
  assert.equal(await p,"customer");
  assert.equal(h.state.role,"customer");
});
test("stale getUser cannot overwrite a cross-tab account switch", async () => {
  const user=deferred();
  const h=setup(()=>user.promise,async()=>"platform_owner");
  const p=h.refresh();
  h.switchTo("new","customer");
  user.resolve({data:{user:{id:"old"}}});
  assert.equal(await p,null);
  assert.equal(h.state.user.id,"new");
  assert.equal(h.state.role,"customer");
});
test("stale role lookup cannot overwrite a cross-tab sign out", async () => {
  const role=deferred();
  const h=setup(async()=>({data:{user:{id:"old"}}}),()=>role.promise);
  const p=h.refresh();
  await new Promise(resolve=>setImmediate(resolve));
  h.switchTo(null,null);
  role.resolve("platform_owner");
  assert.equal(await p,null);
  assert.equal(h.state.user,null);
  assert.equal(h.state.role,null);
});
test("failed lookup leaves no previous role", async () => {
  const h=setup(async()=>({data:{user:{id:"old"}}}),async()=>{throw new Error("offline");});
  await assert.rejects(h.refresh(),/offline/);
  assert.equal(h.state.role,null);
  assert.equal(h.state.loading,false);
  assert.equal(h.state.error,"offline");
});
test("signed-out refresh clears user and role", async () => {
  const h=setup(async()=>({data:{user:null}}),async()=>{throw new Error("unexpected lookup");});
  assert.equal(await h.refresh(),null);
  assert.equal(h.state.user,null);
  assert.equal(h.state.role,null);
  assert.equal(h.state.loading,false);
});
