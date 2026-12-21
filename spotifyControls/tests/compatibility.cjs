const assert = require("node:assert/strict");
const fs = require("node:fs");
const ts = require("typescript");
const code = ts.transpile(fs.readFileSync("index.tsx","utf8"),{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.React});
const out = {};
let saves=0;
const plugins={SpotifyControls:{enabled:true,hoverControls:true,previousButtonRestartsTrack:false,useSpotifyUris:true,showUnfiltered:false,heartPlaylists:{test:"playlist"},privateItems:{key:"private"}}};
const original=structuredClone(plugins.SpotifyControls);
const mock = {SettingsStore:{plain:{plugins},markAsChanged(){saves++}},__esModule:true,default:x=>x, OptionType:{}, Devs:{}, definePluginSettings:x=>x};
new Function("exports","require",code)(out,()=>mock);
assert.equal(out.default.name,"SpotifyControlsPlus");
assert.deepEqual(plugins.SpotifyControlsPlus,original);
assert.deepEqual(plugins.SpotifyControls,{enabled:false,hoverControls:true,useSpotifyUris:true,previousButtonRestartsTrack:false});
const boot=()=>new Function("exports","require",code)({},()=>mock);
boot();
assert.equal(saves,1);
plugins.SpotifyControls.enabled=true;
boot();
assert.equal(plugins.SpotifyControls.enabled,false);
plugins.SpotifyControlsPlus.enabled=false;
plugins.SpotifyControls.enabled=true;
boot();
assert.equal(plugins.SpotifyControls.enabled,true);
delete plugins.SpotifyControlsPlus;
boot();
assert.equal(plugins.SpotifyControlsPlus,undefined);
const patches = out.default.patches;
const samples = [
    "hasConnectedAccount(){return Object.keys(K).length>0}",
    "x.jsx)(a,{userTag:t,occluded:false}",
    "get:a.bind(null,b.c.get),202===x.status",
    "repeat:\"off\"!==e,artists.filter(s=>s.id)&&"
];
const id = "[a-zA-Z_$][a-zA-Z0-9_$]*";
assert.equal(patches.length,samples.length);
assert.equal(new RegExp(patches[2].replacement[1].match.source.replaceAll("\\i",id)).test("1202===x.statusCode"),false);
assert.equal(new RegExp(patches[3].replacement[1].match.source.replaceAll("\\i",id)).test("artistsXfilter(s=>s.id)&&"),false);
patches.forEach(({replacement},i)=>{
    for (const patch of [replacement].flat()){
        const re = new RegExp(patch.match.source.replaceAll("\\i",id));
        assert(re.test(samples[i]),"Patch fixture "+i);
        const patched=samples[i].replace(re,patch.replace);
        assert.notEqual(patched,samples[i]);
        if(i===0){
            const sockets={test:{connected:true},offline:{connected:false}};
            const store=new Function("K","return new class {"+patched+"}") (sockets);
            assert.equal(store.hasConnectedAccount(),true);
            assert.equal(store.vcLinkedSpotifySocket("test"),sockets.test);
            assert.equal(store.vcLinkedSpotifySocket("offline"),undefined);
        }
    }
});
console.log("Six Discord patch patterns matched synthetic fixtures");

