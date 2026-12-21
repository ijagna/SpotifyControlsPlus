global.IS_DISCORD_DESKTOP = true;
const fs = require("node:fs");
const assert = require("node:assert/strict");
const ts = require("typescript");
function load(file, imports) {
    const out = {};
    const js = ts.transpile(fs.readFileSync(file, "utf8"), { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS });
    new Function("exports", "require", js)(out, () => imports);
    return out;
}
const requests = load("SpotifyRequests.ts", {});
let answer, calls = [], errors = [];
const handler = method => async (account, token, params) => {
    calls.push({ method, ...params });
    return answer(params);
};
let presence, cold=true;
const events = [];
const store = load("SpotifyStore.ts", {
    showToast: t => errors.push(t.text),
    FluxDispatcher: { dispatch(event) {
        events.push(event);
        presence = event.track && {track:event.track,startTime:Date.now()-event.position};
        store.handlers.SPOTIFY_PLAYER_STATE(event);
    }},
    ...requests, proxyLazyWebpack: build => build(), Flux: { Store: class { constructor(_, handlers) { this.handlers = handlers; } emitChange() {} } },
    accounts:{getAccounts:()=>[{type:"spotify",id:"test"}]},
    findByProps: () => ({vcLinkedSpotifySocket:id=>({accountId:id}), getPlayerState:()=>presence, getActiveSocketAndDevice: () => cold?undefined:({ socket: { accountId: "test" } }) }),
    findByPropsLazy: () => ({ get: handler("get"), put: handler("put"), post: handler("post") })
}).SpotifyStore;

(async () => {
    const remembered="A".repeat(22);
    global.VencordNative={pluginHelpers:{SpotifyControlsPlus:{desktopConnect:async()=>({track:"spotify:track:"+remembered,position:3500,devices:[]})}}};
    answer=p=>p.url.endsWith(remembered)?{body:{id:remembered,type:"track",album:{},artists:[{}],duration_ms:90000}}:{status:204};
    const stopIdle=store.watchPlayback();
    await new Promise(r=>setTimeout(r,50));
    assert.equal(store.track.id,remembered);
    assert.equal(store.remembered,true);
    assert.equal(store.isPlaying,false);
    assert.equal(store.device,null);
    assert.equal(events.length,0);
    stopIdle();
    // The visible player and hotkey use setPlaying, not the idle strip's resume button.
    answer = p => {
        if (p.url.endsWith("/devices")) return {body:{devices:[{id:"PC",type:"Computer",is_active:false}]}};
        if (!p.query?.device_id) throw {status:404};
        return {status:204};
    };
    store.setPlaying(true);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(errors, []);
    assert.ok(calls.at(-1).url.endsWith("/play"));
    assert.equal(calls.at(-1).query.device_id, "PC");
    await store.setVolume(38);
    assert.deepEqual(calls.at(-1).query, {volume_percent:38,device_id:"PC"});
    await store.next();
    assert.ok(calls.at(-1).url.endsWith("/next"));
    assert.equal(calls.at(-1).query.device_id,"PC");
    console.log("Remembered track: play, volume and skip target idle PC");

    delete global.VencordNative;
    calls=[];
    const item = { uri: "spotify:track:1" };
    answer = () => ({ body: { items: [{ item }, null, { item: null }, { track: item }], next: "next" } });
    const [page] = await Promise.all([store.fetchPlaylistTracks("id", 50), store.fetchPlaylistTracks("id", 50)]);
    assert.equal(calls.length, 1);
    assert.match(calls[0].url, /playlists\/id\/items$/);
    assert.equal(page.nextOffset, 54);
    assert.equal(page.tracks.length, 2);
    answer = () => ({body:{items:[],next:null}});
    assert.equal((await store.fetchPlaylistTracks("empty")).hasMore, false);
    answer = () => { throw { status:403 }; };
    const before = calls.length;
    await assert.rejects(store.fetchPlaylistTracks("private"), e => e.status === 403);
    assert.equal(calls.length, before + 1);
    answer = ({url}) => {
        if (url.endsWith("/items")) throw {status:404};
        return {body:{items:[{track:item}]}};
    };
    assert.equal((await store.fetchPlaylistTracks("legacy")).tracks.length, 1);
    const signal = AbortSignal.abort();
    await assert.rejects(store.fetchPlaylists(signal));
    store.device = { id: "old", is_active: true };
    answer = () => ({body:{devices:[{id:"new"},null]}});
    assert.equal((await store.fetchDevices()).length,1);
    await store.transfer("new");
    assert.equal(calls.at(-1).method, "put");
    assert.equal(calls.at(-1).query, undefined);
    assert.deepEqual(calls.at(-1).body, {device_ids:["new"], play:false});
    store.isPlaying = true;
    await store.transfer("tv");
    assert.deepEqual(calls.at(-1).body, {device_ids:["tv"], play:true});
    assert.equal(calls.at(-1).query, undefined);
    store.isPlaying = false;
    await store.transfer("speaker");
    assert.deepEqual(calls.at(-1).body, {device_ids:["speaker"], play:false});
    await assert.rejects(store.transfer(""));
    // Discord still remembers the desktop. Spotify Connect can route without an ID.
    answer = () => ({ status:204 });
    await store.next();
    assert.equal(calls.at(-1).query, undefined);
    await store.setVolume(47);
    assert.deepEqual(calls.at(-1).query, { volume_percent:47 });
    await store.seek(23000);
    assert.deepEqual(calls.at(-1).query, { position_ms:23000 });
    assert.equal(store.isSettingPosition, false);
    await store.playContext("spotify:playlist:test");
    assert.equal(calls.at(-1).query, undefined);
    const speaker = {
        device:{id:null, is_active:true, name:"Sonos", volume_percent:38},
        item:{id:"one",type:"track",name:"One",duration_ms:240000,album:{images:[]},artists:[{name:"Artist"}]},
        progress_ms:12000, is_playing:true
    };
    answer = () => ({status:200,body:speaker});
    let notify;
    global.VencordNative={pluginHelpers:{SpotifyControlsPlus:{waitForPlayback:n=>n<0?{serial:0,connected:true}:new Promise(r=>notify=serial=>r({serial,connected:true}))}}};
    const stop = store.watchPlayback();
    await new Promise(resolve=>setTimeout(resolve,30));
    assert.equal(store.track.id,"one");
    assert.equal(store.remembered,false);
    cold=false;
    assert.equal(store.volume,38);
    assert.equal(store.mPosition,12000);
    store.handlers.SPOTIFY_SET_DEVICES({devices:[{id:"PC",is_active:false}]});
    assert.equal(store.device.name,"Sonos");
    answer=()=>({status:200,body:{...speaker,item:{...speaker.item,id:"two"},progress_ms:500,is_playing:false}});
    notify(1);
    await new Promise(resolve=>setTimeout(resolve,850));
    assert.equal(store.isPlaying,false);
    assert.equal(store.track.id,"two");
    assert.equal(store.mPosition,500);
    stop();
    notify(2);
    delete global.VencordNative;
    answer=()=>({status:200,body:speaker});
    const commands = [], selections = [];
    global.VencordNative = {pluginHelpers:{SpotifyControlsPlus:{
        restrictedPlayback:async (...args)=>{commands.push(args);return true;},
        selectSpeakerSong:async (...args)=>{selections.push(args);return true;},
        speakerVolume:async (...args)=>{commands.push(args);return args[0]===37;}
    }}};
    speaker.device.is_restricted=true;
    store.applyPlayback(speaker);
    const sync = (visible=true)=>store.syncSpeakerActivity(()=>visible);
    sync();
    assert.equal(events[0].type,"SPOTIFY_PLAYER_STATE");
    assert.equal(events[0].track.id,"one");
    sync();
    assert.equal(events.length,1);
    store.applyPlayback({...speaker,item:{...speaker.item,id:"two"}});
    sync();
    assert.equal(presence.track.id,"two");
    sync(false);
    assert.equal(presence,null);
    assert.equal(store.track.id,"two");
    store.applyPlayback({...speaker,device:{...speaker.device,is_private_session:true}});
    sync();
    assert.equal(presence,null);
    store.applyPlayback(speaker);
    sync();
    store.applyPlayback({...speaker,is_playing:false});
    sync();
    assert.equal(presence,null);
    store.applyPlayback(speaker);
    console.log("Speaker Discord activity, deduplication, privacy and pause passed");
    const previousCalls=calls.length;
    await store.next();
    await store.seek(19000);
    assert.equal(calls.length,previousCalls);
    assert.deepEqual(commands[0],["/next",undefined,"Sonos","one"]);
    assert.deepEqual(commands[1],["/seek",19000,"Sonos","one"]);
    await store.setVolume(37);
    assert.deepEqual(commands[2],[37,"Sonos","one"]);
    assert.equal(calls.length,previousCalls);
    answer=()=>({body:{device:{...speaker.device,name:"Elsewhere"}}});
    await assert.rejects(store.setVolume(38));
    assert.equal(commands.length,4);
    answer=()=>({status:204});
    const pl="spotify:playlist:"+"P".repeat(22), song="spotify:track:"+"S".repeat(22);
    await store.playContext(pl,song);
    assert.deepEqual(selections,[[pl,song]]);
    store.device={id:"pc",is_active:true};
    await store.playContext(pl,song);
    assert.deepEqual(calls.at(-1).body,{context_uri:pl,offset:{uri:song}});
    assert.equal(selections.length,1);
    answer=()=>{throw {status:403,body:{error:{message:"Restricted device"}}}};
    await store.playContext(pl,song);
    assert.equal(selections.length,2);
    assert.equal(commands.length,4);
    console.log("Restricted controls and speaker change safeguards passed");
    store.device = { id:"pc", is_active:true };
    const beforeRetry = commands.length;
    answer = p => {
        if (p.url.endsWith("/seek")) throw {status:403,body:{error:{message:"Restricted device"}}};
        return {body:{...speaker,item:{...speaker.item,id:"replacement"}}};
    };
    await assert.rejects(store._req("put","/seek",{query:{position_ms:12000}}));
    assert.equal(commands.length,beforeRetry,"never seek the replacement song");
    console.log("Restricted playback fallback rejects a changed track");
    store.device = { id:"pc",is_active:true };
    let releaseVolume;
    answer = () => new Promise(resolve => { releaseVolume = resolve; });
    const level = store.volume;
    const write = store.setVolume(89);
    await new Promise(resolve => setImmediate(resolve));
    store.device = { id:"other",is_active:true };
    releaseVolume({status:204});
    await write;
    assert.equal(store.volume,level,"late volume cannot overwrite the new device");
    let wake = 0;
    store.device = { id:"PC",is_active:false };
    answer = () => { if (!wake++) throw {status:404}; return {status:204}; };
    await store.resume();
    assert.deepEqual(calls.at(-1).query,{device_id:"PC"});
    console.log("Active routing, speaker sync, remote skip and idle wake passed");
    const start = Date.now();
    answer = () => { throw {status:429,headers:{"retry-after":"20"}}; };
    await assert.rejects(store.fetchDevices(),e=>e.retryAt>=start+20000);
    const count = calls.length;
    await assert.rejects(store.fetchQueue(),e=>e.status===429);
    assert.equal(calls.length,count);
    console.log("Playlist routes, paging, cancellation, deduplication, devices and cooldown passed");
})();
