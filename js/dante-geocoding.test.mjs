import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

async function loadGeocoder() {
  const source=await readFile(new URL("./dante-geocoding.js",new URL("./js/",import.meta.url)),"utf8");
  let calls=0;
  const context={
    window:{DANTE_GEOAPIFY_KEY:"test-key",__DANTE_PERF__:{mark(){},record(){}}},
    URL,performance:{now:()=>1},Date,Map,Promise,Set,String,Number,Math,Array,Object,Error,
    fetch:async url=>{calls++;return {ok:true,json:async()=>({features:[{properties:{lat:-32.07,lon:-64.53,formatted:"Calle 1, Santa Rosa de Calamuchita"}}]})};}
  };
  vm.runInNewContext(source,context);
  return {api:context.window.DanteGeocoding,calls:()=>calls};
}
test("autocomplete caches repeated normalized queries",async()=>{
  const g=await loadGeocoder();
  const first=await g.api.autocomplete("  Calle 1 ");
  const second=await g.api.autocomplete("calle 1");
  assert.equal(first.length,1);assert.deepEqual(JSON.parse(JSON.stringify(second)),JSON.parse(JSON.stringify(first)));
  assert.equal(g.calls(),1);assert.equal(g.api.cacheStats.hits,1);
});
test("reverse geocoding caches coordinates rounded to five decimal places",async()=>{
  const g=await loadGeocoder();
  await g.api.reverseDetails({lat:-32.070001,lon:-64.530001});
  await g.api.reverseDetails({lat:-32.070002,lon:-64.530002});
  assert.equal(g.calls(),1);assert.equal(g.api.cacheStats.reverseEntries,1);
});
