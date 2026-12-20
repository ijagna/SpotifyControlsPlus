// Deterministic virtual time. No real Spotify, Discord or network calls.
const fs = require("node:fs");
const assert = require("node:assert/strict");
const ts = require("typescript");
global.IS_DISCORD_DESKTOP = true;
let now = 100000, seq = 0;
const timers = new Map();
Date.now = () => now;
global.setTimeout = (run, ms) => {
    timers.set(++seq, {run, time: now + ms});
    return seq;
};
global.clearTimeout = id => timers.delete(id);
const flush = () => new Promise(resolve => setImmediate(resolve));
async function advance(ms) {
    const end = now + ms;
    await flush();
    for (let count=0; ;count++) {
        assert(count < 100, "timer spin");
        const next = [...timers].sort((a,b)=>a[1].time-b[1].time)[0];
        if (!next || next[1].time > end) break;
        timers.delete(next[0]);
        now = next[1].time;
        next[1].run();
        await flush();
    }
    now=end;
}
function load(name, imports={}) {
    const out={};
    const js=ts.transpile(fs.readFileSync(name,"utf8"),{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS});
    new Function("exports","require",js)(out,()=>imports);
    return out;
}
const requests=load("SpotifyRequests.ts");
let calls=0, playing=true, notify, healthy=true, failure;
const native={waitForPlayback: n => n<0 ? {serial:0,connected:healthy} : new Promise(r=>notify=r)};
global.VencordNative={pluginHelpers:{SpotifyControlsPlus:native}};
const store=load("SpotifyStore.ts",{
    ...requests,proxyLazyWebpack:f=>f(),Flux:{Store:class {emitChange() {}}},
    findByProps:()=>({getActiveSocketAndDevice:()=>({socket:{accountId:"mock"}})}),
    findByPropsLazy:()=>({get:async()=>{
        calls++;
        if (failure==="hang") return new Promise(()=>{});
        if (failure) throw failure;
        return {status:200,body:{device:{is_active:true,is_restricted:true},is_playing:playing,
            item:{type:"track",id:"song",album:{},artists:[{}],duration_ms:300000}}};
    }})
}).SpotifyStore;
async function playback() {
    const stop=store.watchPlayback();
    await advance(59999);
    assert.equal(calls,4);
    assert.ok(store.confirmedUntil>now);
    notify({serial:0,connected:false});
    await advance(5200);
    assert.equal(calls,6);
    notify({serial:1,connected:true});
    await advance(2200);
    assert.equal(calls,8);
    playing=false;
    notify({serial:2,connected:true});
    await advance(2200);
    assert.equal(calls,10);
    await advance(29000);
    assert.equal(calls,10);
    await advance(1100);
    assert.equal(calls,11);
    stop();
    assert.equal(timers.size,0);
    calls=0;
    healthy=false;
    failure="hang";
    const end=store.watchPlayback();
    await advance(10999);
    assert.equal(calls,1);
    failure=new Error("offline");
    await advance(1);
    assert.equal(calls,2);
    await advance(1999);
    assert.equal(calls,2);
    failure=null;
    await advance(1);
    assert.equal(calls,3);
    end();
    assert.equal(timers.size,0);
    let writes=0;
    const write=requests.request("mock",null,()=>{writes++;return new Promise(()=>{});});
    const result=assert.rejects(write,/timed out/);
    await advance(20000);
    await result;
    assert.equal(writes,1);
    console.log("Adaptive 15s/30s checks, disconnect, reconnect, hung reads, backoff and single writes passed");
}
async function queue() {
    const src=fs.readFileSync("PlaylistBrowser.tsx","utf8");
    const transpile=s=>ts.transpile(s,{target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.React});
    const helpers=transpile(src.slice(src.indexOf("function compactTrack"),src.indexOf("window.addEventListener(\"vc-spotify-plus-playlist-changed")));
    const {compactTrack,cachePlaylist,playlistCache}=new Function(helpers+";return {compactTrack,cachePlaylist,playlistCache}")();
    const item=compactTrack({name:"Track",uri:"uri",album:{name:"Album",uri:"album",images:[1]},artists:[{id:"artist",name:"Name"}],large:[1]});
    assert.equal(item.artists[0].id,"artist");
    assert.equal(item.album.uri,"album");
    assert(!item.large&&!item.album.images);
    cachePlaylist("a","1",Array(20000).fill(item));
    cachePlaylist("b","1",Array(5001).fill(item));
    cachePlaylist("c","1",Array(26000).fill(item));
    assert.deepEqual([...playlistCache.keys()],["b"]);
    let tick, reads=0, serial=0, offline=true;
    native.getQueueSerial=async()=>serial;
    const ui={React:{createElement:()=>null},useStateFromStores:()=>null,useEffect:fn=>fn(),useState:v=>[v,()=>{}],
        useRef:current=>({current}),cl:x=>x,classes:()=>"",Icon:()=>{},setInterval:fn=>{tick=fn;},
        SpotifyStore:{liveQueue:async()=>{reads++;if(offline)throw Error();return {items:[]};}}};
    const code=transpile(src.slice(src.indexOf("function UpNext()"),src.indexOf("interface Selected")));
    new Function(...Object.keys(ui),code+";UpNext()")(...Object.values(ui));
    await flush();
    for(let i=0;i<10;i++){now+=550;await tick();}
    assert.equal(reads,3);
    offline=false;
    serial++;
    await tick();
    await tick();
    assert.equal(reads,4);
    console.log("Queue outage: 3 reads in 5.5s, immediate recovery on changed serial, compact playlist cache and eviction passed");
}
playback().then(queue).catch(e=>{console.error(e);process.exitCode=1;});
