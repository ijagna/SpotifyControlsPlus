const fs = require("node:fs");
const assert = require("node:assert/strict");
const ts = require("typescript");
const src = fs.readFileSync("Heart.tsx","utf8") + "\nexport { contains, save };";
const js = ts.transpile(src, { target:ts.ScriptTarget.ES2022, module:ts.ModuleKind.CommonJS, jsx:ts.JsxEmit.React });
let account = "one", version = "a", reads = 0, swap = false, fail = false;
const uri = "spotify:track:" + "b".repeat(22);
const dest = { id:"a".repeat(22), name:"Test" };
const calls = [];
const store = {
    playlistAccount:()=>account,
    _call:async()=>({body:{snapshot_id:version}}),
    fetchPlaylistTracks:async(id,offset)=>{
        reads++;
        if (fail) throw new Error("denied");
        if (swap) account = "other";
        return offset ? { tracks:version==="b"?[]:[{uri}], hasMore:false } : {tracks:[],nextOffset:50,hasMore:true};
    }
};
const native = { async playlistAction(ac,action,id,song){
    if (action!=="status") calls.push([action,id,song]);
    return {connected:true};
}};
const out={};
new Function("exports","require","VencordNative","window",js)(out,()=>({SpotifyStore:store,sleep:async()=>{}}),{pluginHelpers:{SpotifyControlsPlus:native}},new EventTarget());
(async()=>{
    assert(await out.contains(account,dest.id,uri));
    await out.save(account,dest,uri,true);
    assert.equal(reads,2);
    assert.equal(calls.length,0);
    await out.save(account,dest,uri,false);
    assert.deepEqual(calls,[["remove",dest.id,uri]]);
    version="b";
    assert.equal(await out.contains(account,dest.id,uri),false);
    await out.save(account,dest,uri,false);
    assert.equal(calls.length,1);
    await out.save(account,dest,uri,true);
    assert.deepEqual(calls[1],["add",dest.id,uri]);
    version="c";
    assert(await out.contains(account,dest.id,uri));
    version="d";
    fail=true;
    await assert.rejects(out.save(account,dest,uri,true));
    fail=false;
    swap=true;
    await assert.rejects(out.save(account,dest,uri,true));
    assert.equal(calls.length,2);
    console.log("Heart membership, paging, cache, duplicate prevention, removal and account checks passed");
})();
