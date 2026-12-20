const fs = require("node:fs"), ts = require("typescript"), assert = require("node:assert/strict");
const out = {};
const code = ts.transpile(fs.readFileSync("native.ts","utf8"),{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS});
new Function("require","exports",code)(id=>id==="electron"?{}:require(id),out);
(async()=>{
    for (const [action,value] of [["/repeat","all"],["/shuffle",1],["/seek",-1],["/seek",NaN],["/pause",true],["/volume",44],["/unknown",0]])
        assert.equal(await out.restrictedPlayback(null,action,value,"Room","A".repeat(22)),false);
    assert.equal(await out.restrictedPlayback(null,"/seek","44"),false);
    assert.equal(await out.restrictedPlayback(null,"/unknown"),false);
    assert.equal(await out.speakerVolume(null,101,"Test","A".repeat(22)),false);
    console.log("Spicetify transport and volume command validation passed");
})();
