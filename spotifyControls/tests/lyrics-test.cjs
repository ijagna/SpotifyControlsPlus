const ts=require("typescript"),assert=require("assert");
const src=require("fs").readFileSync("Lyrics.tsx","utf8");
const parse=new Function(ts.transpile(src.slice(src.indexOf("function parseLines"),src.indexOf("function Sheet")),{target:ts.ScriptTarget.ES2022})+"; return parseLines")();
const lines=parse("[ar:X]\n[01:01.234][00:02.1]test\n[00:09.50]\n[00:12]end");
assert.deepEqual(lines.map(l=>l.ms),[2100,9500,12000,61234]);assert.equal(lines[1].text,"♪");assert.equal(parse("").length,0);
const tick=new Function("SpotifyStore","lines","setCurrent","o = {offset:0}",src.slice(src.indexOf("const tick ="),src.indexOf("const interval =")));
for(const [position,expected] of [[0,-1],[2200,0],[61234,3],[12000,2],[9500,1]])tick({position},lines,i=>assert.equal(i,expected));
console.log("Lyrics timing checks passed")

assert.equal(parse("[00:78]invalid").length,0);

tick({position:1900},lines,i=>assert.equal(i,0),{offset:300});
tick({position:2200},lines,i=>assert.equal(i,-1),{offset:-300});
