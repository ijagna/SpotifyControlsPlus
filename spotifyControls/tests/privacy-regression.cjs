const fs=require('fs'),ts=require("typescript"),assert=require("assert");
const code=ts.transpile(fs.readFileSync('Privacy.ts','utf8'),{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS});
const tick=()=>new Promise(resolve=>setImmediate(resolve));
async function test(initial){
 const account={id:"me",type:"spotify",showActivity:false};
 const settings={privateItems:{},automaticPrivacy:true,showUnfiltered:initial};
 const exports={},calls=[];
 const mock={findStoreLazy:()=>({getAccounts:()=>[account]}),findByPropsLazy:()=>({async setShowActivity(type,id,value){calls.push(value);await tick();account.showActivity=value;}}),settings:{store:settings,use:()=>settings},useStateFromStores:(s,f)=>f(),useEffect:f=>f(),useState:()=>[0,()=>{}]};
 new Function('exports','require',code)(exports,()=>mock);
 const track=(id,album="z")=>({id:id.repeat(22),name:id,artists:[{id:"x".repeat(22),name:"artist"}],album:{id:album.repeat(22),name:album}});
 const render=t=>exports.usePrivacy(t);
 async function check(t,expected){render(t);await tick();await tick();assert.equal(render(t).visible,expected);if(!t)return;assert.equal(exports.canSharePlayback("me",t.id),expected);assert.equal(exports.canSharePlayback("other",t.id),false)}
 const a=track("a"),b=track("b"),c=track("c","y"),d=track("d","y");
 await check(null,false);await check(c,initial);await check(d,initial); settings.privateItems["spotify:album:"+a.album.id]="z";
 await check(a,false);
 render(a).toggle();await check(a,true);await check(a,true);await check(b,false);
 await check(c,initial);
 render(c).toggle();await check(c,!initial);await check(d,initial);
 render(d).toggle();render(d);render(c);await check(c,initial);
 settings.privateItems["spotify:artist:"+c.artists[0].id]="artist";await check(c,false);
 settings.automaticPrivacy=false;await check(c,initial);
 account.showActivity=!initial;await check(c,!initial);await check(d,!initial); console.log("passed baseline",initial,calls.length);
}
test(true).then(()=>test(false));




