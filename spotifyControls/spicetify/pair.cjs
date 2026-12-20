const fs=require("node:fs"),path=require("node:path"),crypto=require("node:crypto");
const config=process.env.SPICETIFY_CONFIG;
if(!config || !fs.existsSync(path.join(config,"config-xpui.ini")))throw Error("Set SPICETIFY_CONFIG to the active config directory first.");
const template=fs.readFileSync(path.join(__dirname,"vc-speaker.js"),"utf8");
fs.writeFileSync(path.join(config,"Extensions","vc-speaker.js"),template.replace("LOCAL_KEY",crypto.randomBytes(32).toString("hex")));
