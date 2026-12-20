const fs = require("node:fs"), path = require("node:path"), cp = require("node:child_process");
process.chdir(path.dirname(__dirname));
for (const f of fs.readdirSync(__dirname).filter(f=>f.endsWith(".cjs") && f !== "run.cjs"))
    cp.execFileSync(process.execPath, [path.join(__dirname, f)], {stdio:"inherit"});
