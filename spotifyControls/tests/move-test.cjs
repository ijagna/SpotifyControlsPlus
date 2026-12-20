const ts=require("typescript"),assert=require("assert");
const src=require("fs").readFileSync("Lyrics.tsx","utf8");
const adjust=new Function("innerWidth","innerHeight",ts.transpile(src.slice(src.indexOf("type Box"),src.indexOf("export function useLyrics")),{target:ts.ScriptTarget.ES2022})+";return adjustBox")(900,650);
const box={left:110,top:105,width:300,height:260};
for(const e of ["","n","s","e","w","nw","ne","sw","se"])for(const d of [-1000,-20,20,1000]){
 const b=adjust(box,e,d,d);
 assert(b.left>=0&&b.top>=0&&b.width>=220&&b.height>=180&&b.left+b.width<=900&&b.top+b.height<=650);
 if(e.includes("w"))assert.equal(b.left+b.width,410);
 if(e.includes("n"))assert.equal(b.top+b.height,365);
}
console.log("36 checks passed")

