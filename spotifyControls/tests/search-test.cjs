const fs=require("fs"),assert=require("assert"),ts=require("typescript");
const src=fs.readFileSync("PlaylistBrowser.tsx","utf8");
const code=src.slice(src.indexOf("    const words ="),src.indexOf("    const checked ="));
const match=new Function("groups","query",ts.transpile(code+"\nreturn matches;",{target:ts.ScriptTarget.ES2022}));
const t={name:"Eventually",artists:[{name:"Tame Impala"}],uri:"song"};
const groups=["Tame","Drive"].map(uri=>({playlist:{uri},tracks:[t,t]}));
const play=(...args)=>args;
const click=src.match(/onClick=\{\(\) => (play\(playlist.uri, track.uri\))\}/)[1];
for(const q of ["EVENTUALLY","impala eventually","Tame"])assert.deepEqual(match(groups,q).map(({playlist,track})=>eval(click)),[["Tame","song"],["Drive","song"]]);
assert.equal(match(groups,"unrelated").length,0);
console.log("Passed")

