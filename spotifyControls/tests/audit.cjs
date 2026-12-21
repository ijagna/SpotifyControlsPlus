const fs = require("node:fs"), assert = require("node:assert/strict"), ts = require("typescript");
const { test } = require("node:test");
function load(file, imports = {}) {
    const out = {};
    const code = ts.transpile(fs.readFileSync(file, "utf8"), {
        target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS
    });
    new Function("exports", "require", code)(out, () => imports);
    return out;
}

test("an account switch during a visibility write still applies the new account's rule", async () => {
    let account = { id: "first", type: "spotify", showActivity: true };
    const calls = [];
    const settings = { privateItems: {}, automaticPrivacy: true, showUnfiltered: false };
    const privacy = load("Privacy.ts", {
        settings: { store: settings, use: () => settings },
        findStoreLazy: () => ({ getAccounts: () => [account] }),
        findByPropsLazy: () => ({ async setShowActivity(_, id, visible) { calls.push([id, visible]); } }),
        useEffect: fn => fn(), useStateFromStores: (_, read) => read(), useState: () => [0, () => {}]
    });
    const track = { id: "a".repeat(22), name: "Song", artists: [] };
    privacy.usePrivacy(track);
    account = { ...account, id: "second" };
    privacy.usePrivacy(track);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(calls, [["first", false], ["second", false]]);
});

test("rate limits survive nested HTTP errors and overlapping responses", async () => {
    const { request } = load("SpotifyRequests.ts");
    const start = Date.now();
    const fail = seconds => request("user", null, async () => {
        throw { response: { status: 429, headers: { "retry-after": seconds } } };
    });
    const results = await Promise.allSettled([fail(90), fail(1)]);
    for (const result of results) assert.ok(result.reason.retryAt >= start + 90000);
    await assert.rejects(request("user", null, async () => {}), e => e.status === 429);
});

test("a stopped bridge stays stopped when a late command arrives", async () => {
    let starts = 0;
    const out = {};
    const code = ts.transpile(fs.readFileSync("native.ts","utf8"), {target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS});
    new Function("exports","require","setInterval",code)(out, id => id === "electron" ? {app:{getPath:()=>""}} :
        id === "node:fs" ? {existsSync:()=>false} : require(id), () => ++starts);
    out.speakerBridge(null,false);
    assert.equal(await out.speakerVolume(null,10,"test","a".repeat(22)),false);
    assert.equal(starts,0);
});

test("a delayed seek respects track changes, device changes and unmount", () => {
    const source = fs.readFileSync("PlayerComponent.tsx","utf8");
    const code = ts.transpile(source.slice(source.indexOf("function useDelayedControl"), source.indexOf("function SpotifySeekBar")), {target:ts.ScriptTarget.ES2022});
    let timer, cleanup;
    const store = { playlistAccount: () => "me", device: { id: "PC" }, track: { id:"first" } };
    const hook = new Function("React","useEffect","SpotifyStore","setTimeout","clearTimeout",code+";return useDelayedControl")(
        {useRef: () => ({})}, f => cleanup = f(), store, fn => timer = fn, () => timer = undefined);
    const calls = [];
    const seek = hook(v => calls.push(v), "first");
    seek(10);
    store.track.id = "next";
    timer();
    store.track.id = "first";
    seek(20);
    store.device.id = "other";
    timer();
    seek(30);
    timer();
    seek(40);
    cleanup();
    assert.equal(timer, undefined);
    assert.deepEqual(calls,[30]);
});
