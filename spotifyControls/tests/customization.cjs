const fs=require("fs"), assert=require("node:assert/strict"),ts=require("typescript");
const React={
    Fragment:"fragment",Children:{toArray:x=>x},
    createElement:(type,props,...children)=>({type,props:props??{},children}),
    useRef:current=>({current}), useMemo:f=>f()
};
const store={appearance:{},privateItems:{hidden:"abc"},heartPlaylists:{a:"list"}};
const settings={store,plain:store,use:()=>store};
let effects=[], refreshes=0;
const common={React,useEffect:fn=>effects.push(fn),useStateFromStores:(_,fn)=>fn(),useState:v=>[v,()=>refreshes++]};
function load(file,extra={}){
    const js=ts.transpile(fs.readFileSync(file,"utf8"),{jsx:ts.JsxEmit.React,target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS});
    const out={};
    new Function("exports","require",js)(out,()=>({...common,settings,SpotifyStore:player,...extra}));
    return out;
}
const player={track:null, setPlaying:()=>calls++};
const a=load("Appearance.tsx");
const x=load("Extras.tsx",a);
const def=a.useOptions();
assert.equal(def.layout,"Classic");
assert.equal(def.palette,"Spotify");
assert(!def.blur && !def.gradient && def.wheel && def.preview);
assert.equal(a.swatch(new Uint8ClampedArray([0,0,0,255])),"#b5bdcc");
const green=a.swatch(new Uint8ClampedArray([0,225,65,255]));
assert.equal(green,"#00e141");
a.change({palette:"Custom",accent:"#12aa66",blur:true});
assert.equal(a.useTheme(a.useOptions())["--spotify"],"#12aa66");
function flatten(el){
    return !el || typeof el!=="object"?[]:Array.isArray(el)?el.flatMap(flatten):[el,...el.children.flatMap(flatten)];
}
effects=[];
const tree=flatten(a.Preferences());
let wheelSettings;
tree[0].props.ref.current={
    addEventListener(type,fn,options){assert.equal(type,"wheel");assert.equal(options.passive,false);wheelSettings=fn;},
    removeEventListener(type,fn){assert.equal(fn,wheelSettings);}
};
const detach=effects[0]();
const row=x.Ordered({row:1,children:a.rows[1]}).children.flat().filter(Boolean);
assert.deepEqual(row.map(r=>r.children[0]),a.rows[1]);
tree.find(t=>t.props["aria-label"]==="Move Shuffle right").props.onClick();
assert.equal(store.appearance.order[4],"Shuffle");
assert.equal(store.appearance.blur,true);
tree.find(t=>t.props.className==="scp-reset").props.onClick();
assert.deepEqual(a.useOptions(),def);
assert.deepEqual(store.privateItems,{hidden:"abc"});
assert.deepEqual(store.heartPlaylists,{a:"list"});
let key,calls=0;
global.document={addEventListener:(_,f)=>key=f, removeEventListener:()=>key=null};
effects=[];
x.useHotkeys({...def,shortcuts:true},true);
const cleanup=effects.pop()();
const press={ctrlKey:true,altKey:true,key:"p",preventDefault(){}};
key({...press,target:{closest:()=>true}});
assert.equal(calls,0);
key(press);
assert.equal(calls,1);
cleanup();
assert.equal(key,null);
console.log("Customization defaults, palette, control order, privacy-safe reset and shortcut focus passed");

const source=fs.readFileSync("PlayerComponent.tsx","utf8");
const wheel=ts.transpile(source.slice(source.indexOf("function wheel("), source.indexOf('el.addEventListener("wheel"')),{target:ts.ScriptTarget.ES2022});
const sends=[];
const handle=new Function("latest","o","setLocal","send",wheel+";return wheel;")({current:98},def,()=>{},v=>sends.push(v));
for(const deltaY of [-1,-1,1,1]) handle({deltaY,preventDefault(){},stopPropagation(){}});
handle({deltaY:1,ctrlKey:true});
assert.deepEqual(sends,[100,95,90]);
console.log("Wheel clamping, step and Ctrl+wheel passthrough passed");

global.HTMLInputElement=class {};
const sliders=tree.filter(t=>t.type==="input" && t.props.type==="range");
assert(sliders.length>=15);
for(const {props} of sliders){
    const key=props["data-option"];
    const target=Object.assign(new HTMLInputElement(),props,{dataset:{option:key},valueAsNumber:props.min});
    let stopped=0;
    const spin=(deltaY,ctrlKey=false)=>wheelSettings({target,deltaY,ctrlKey,preventDefault(){stopped++},stopPropagation(){stopped++}});
    spin(-1);
    assert.equal(store.appearance[key],key==="width"?240:key==="height"?160:props.min+props.step,key);
    spin(1);
    assert.equal(store.appearance[key],props.min);
    spin(1);
    assert.equal(target.valueAsNumber,props.min);
    target.valueAsNumber=props.max;
    spin(-1);
    assert.equal(target.valueAsNumber,props.max);
    spin(1,true);
    assert.equal(stopped,8);
}
console.log("Settings wheel up/down, limits and modifier passthrough passed for",sliders.length,"sliders");
detach();

const render=()=>flatten(a.Preferences());
const checks=()=>render().filter(t=>t.props.type==="checkbox");
for (const [i,input] of checks().entries()){
    const before=refreshes;
    input.props.onChange({target:{checked:!input.props.defaultChecked}});
    assert(refreshes>before);
    assert.equal(checks()[i].props.defaultChecked,!input.props.defaultChecked);
}
for(const {props} of sliders){
    const key=props["data-option"];
    for(const value of [props.max,props.max-props.step,props.min]){
        const before=refreshes;
        props.onChange({target:{value:String(value)}});
        assert(refreshes>before);
        const span=render().find(t=>t.type==="span" && t.children[0]?.props?.["data-option"]===key);
        assert.equal(span.children[0].props.defaultValue,value);
        if(value) assert.equal(parseFloat(span.children[1].children[0]),value);
    }
}
console.log("Checkbox and slider render checks passed");
