const ts=require("typescript"),fs=require("fs"),assert=require("assert");
const src=fs.readFileSync("native.ts","utf8");
const code=ts.transpile(src,{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS});
let mod={},handler,calls=0,refresh=0,stored;
const electron={app:{getPath:()=>"work"},safeStorage:{isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s),decryptString:b=>b.toString()},shell:{openExternal:async url=>{
const q=new URL(url).searchParams;
assert.equal(q.get("code_challenge_method"),"S256");
for(const state of ["bad",q.get("state")])handler({method:"GET",headers:{host:"127.0.0.1:43821"},url:"/callback?code=fake&state="+state},{setHeader(){},writeHead(n){assert.equal(n,400);return this},end(){}})
}}};
const mock=name=>name==="electron"?electron:name==="node:http"?{createServer:f=>{handler=f;return{once(){},listen(p,h,cb){assert.equal(h,"127.0.0.1");cb()},close(){}}}}:name==="node:fs"?{existsSync:()=>!!stored,writeFileSync:(f,b)=>stored=b,readFileSync:()=>stored,renameSync(){},rmSync:()=>stored=null}:require(name);
let wrong=true,revoked=false; const api=async(url,opts)=>{
if(url.endsWith("/me")) return {ok:true,json:async()=>({id:wrong?"other":"test"})}; if(url.endsWith("/token")){if(revoked)return {ok:false,status:400};
if(opts.body.has("refresh_token"))refresh++;
return {ok:true,json:async()=>({access_token:"fake",refresh_token:"dummy",expires_in:3600})}}
assert(url.endsWith("/items"));if(opts.method==="DELETE"){assert.deepEqual(JSON.parse(opts.body),{items:[{uri:"spotify:track:"+"b".repeat(22)}]});return {ok:true,status:200}}assert.equal(JSON.parse(opts.body).uris.length,1);
return ++calls===1||revoked?{status:401}:{ok:true,status:201}
};
new Function("require","exports","fetch",code)(mock,mod,api);
(async()=>{
const act=(...args)=>mod.playlistAction({},"test",...args);
assert.equal((await act("status")).connected,false);
assert.equal((await act("connect")).connected,false);assert(!stored);wrong=false;assert((await act("connect")).connected);assert.equal((await mod.playlistAction({},"other","status")).connected,false);
assert((await act("add","bad","bad")).error);
assert((await act("add","a".repeat(22),"spotify:track:"+"b".repeat(22))).connected);
assert.equal(refresh,1);assert.equal(calls,2);
assert((await act("remove","a".repeat(22),"spotify:track:"+"b".repeat(22))).connected);assert((await act("remove","bad","bad")).error);
revoked=true;assert.equal((await act("add","a".repeat(22),"spotify:track:"+"b".repeat(22))).connected,false);assert(!stored);revoked=false;await act("connect");await act("disconnect");assert.equal((await act("status")).connected,false);
console.log("Mock sign-in, state rejection, invalid item, add, refresh and disconnect passed")
})()

