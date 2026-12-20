const fs = require("node:fs"), assert = require("node:assert/strict"), ts = require("typescript");
const path = require("node:path"), os = require("node:os");
function load(file, imports) {
    const code = ts.transpile(fs.readFileSync(file, "utf8"), { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React });
    const out = {};
    new Function("exports", "require", code)(out, () => imports);
    return out;
}
const { SettingsStore } = load("../../shared/SettingsStore.ts", {});
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "scp-settings-"));
const file = path.join(dir, "settings.json");
function launch() {
    const state = new SettingsStore(JSON.parse(fs.readFileSync(file, "utf8")));
    state.addGlobalChangeListener(data => {
        // Electron must clone the settings before the main process can persist them.
        fs.writeFileSync(file, JSON.stringify(structuredClone(data)));
    });
    const settings = {
        get store() { return state.store.plugins.SpotifyControlsPlus; },
        get plain() { return state.plain.plugins.SpotifyControlsPlus; },
        use() { return this.store; }
    };
    return load("Appearance.tsx", { settings });
}
try {
    fs.writeFileSync(file, JSON.stringify({plugins:{SpotifyControlsPlus:{appearance:{order:["Queue","Search"],bars:true}}}}));
    const first = launch();
    first.change({step:13});
    first.change({hidden:["Heart"],box:{left:20,top:30,width:500,height:200}});
    first.change({layout:"Compact",blur:true});
    const second = launch();
    assert.equal(second.useOptions().step,13);
    assert.equal(second.useOptions().layout,"Compact");
    assert.equal(second.useOptions().blur,true);
    const { order, hidden, box } = second.useOptions();
    second.change({bars:false, order, hidden, box});
    const saved = launch().useOptions();
    assert.deepEqual(saved.order,["Queue","Search"]);
    assert.deepEqual(saved.hidden,["Heart"]);
    assert.equal(saved.box.left,20);
    assert.equal(saved.bars,false);
    console.log("Settings survived two fresh store launches and a subsequent edit");
} finally {
    fs.unlinkSync(file);
    fs.rmdirSync(dir);
}
