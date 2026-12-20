const assert = require("node:assert/strict");
const ts = require("typescript");
const source = require("node:fs").readFileSync("PlaylistBrowser.tsx","utf8");
const code = ts.transpile(source.slice(source.indexOf("function UpNext()"),source.indexOf("interface Selected")),{
    target:ts.ScriptTarget.ES2022, jsx:ts.JsxEmit.React
});
const calls = [];
const notices = [];
const items = [0,1,2].map(i=>({entry:{uid:String(i)},uri:String(i)}));
const React = {createElement:(tag,props,...children)=>({props,children})};
const mock = {
    React, showToast:v=>notices.push(v), useStateFromStores:()=>null, useEffect:()=>{},
    useState:v=>[v===null?{items}:v,()=>{}], useRef:current=>({current}),
    cl:x=>x, classes:()=>"", Icon:()=>{}, sleep:async()=>{},
    SpotifyStore:{editQueue:async(kind,song,anchor,after)=>calls.push([kind,song.uri,anchor?.uri,after])}
};
const panel = new Function(...Object.keys(mock),code+";return UpNext()")(...Object.values(mock));
const rows=panel.children.at(-1).children[0];
const list={getBoundingClientRect:()=>({top:0,bottom:114,left:0,right:200}),
    children:rows.map((_,i)=>({getBoundingClientRect:()=>({top:i*38,bottom:(i+1)*38})}))};
function gesture(from,to,cancel=false) {
    const row=rows[from].props;
    const e={pointerId:1,isPrimary:true,button:0,clientX:25,clientY:38*from+18,
        currentTarget:{parentElement:list,setPointerCapture(){}}, detail:1};
    row.onPointerDown(e);
    e.clientY=38*to+18;
    row.onPointerMove(e);
    if(cancel) row.onPointerCancel();
    row.onPointerUp(e);
    row.onLostPointerCapture();
    row.onClick(e);
}
gesture(0,2);
gesture(2,0);
gesture(1,2,true);
gesture(1,1);
rows[0].props.onClick({detail:1,shiftKey:true});
delete items[2].entry;
rows[2].props.onClick({detail:1});
assert.equal(notices.length,1);
assert.deepEqual(calls,[["move","0","2",true],["move","2","0",false],["jump","1",undefined,false],["jump","0",undefined,false]]);
console.log("Pointer drag up/down, cancellation, post-drag click suppression and direct-only jumps passed");
