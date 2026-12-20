/*
 * SpotifyControlsPlus for Vencord
 * SPDX-License-Identifier: GPL-3.0-or-later
 */
import type { PluginNative } from "@utils/types";
import { React, useEffect, useState, useStateFromStores } from "@webpack/common";

import { settings } from ".";
import { HeartSettings } from "./Heart";
import { SpotifyStore } from "./SpotifyStore";

export const rows = [
    ["Queue", "Playlists", "Search"],
    ["Shuffle", "Previous", "Play", "Next", "Repeat", "Privacy"],
    ["Devices", "Volume", "Heart"]
];

export const defaults = {
    palette: "Spotify", accent: "#1db954", background: "#362647", gradient: false, blur: false,
    smooth: false, bars: false, scroll: false, layout: "Classic", artwork: "Default", corners: 3, radius: 0,
    thickness: 3, rounded: false, hidden: [] as string[], order: rows.flat(), width: 0, height: 0, queueRows: 3,
    step: 5, wheel: true, preview: true, remaining: false, idle: 5, middle: false,
    rememberMenu: false, hover: 350, queueHover: 0, closeDelay: 350, lyrics: true,
    font: 18, spacing: 8, center: false, opacity: 100, offset: 0, remember: false,
    highlight: "Classic", past: false, follow: "Smooth", lyricColor: "#20232d", solid: false,
    device: false, album: false, upcoming: false, explicit: false, year: false, percent: false,
    shortcuts: false, playKey: "P", prevKey: "J", nextKey: "K",
    box: null as null | { left: number; top: number; width: number; height: number; }
};
export type Options = typeof defaults;
export function useOptions(): Options {
    const prefs = settings.use(["appearance"]).appearance;
    return { ...defaults, ...prefs };
}
export function change(patch: Partial<Options>) {
    // Nested settings proxies cannot cross Electron IPC. Read plain data, then
    // publish through the store so Vencord still notifies listeners and saves.
    const next = { ...settings.plain.appearance, ...patch };
    if (patch.order) next.order = [...patch.order];
    if (patch.hidden) next.hidden = [...patch.hidden];
    if (patch.box) next.box = { ...patch.box };
    settings.store.appearance = next;
}

// Favor colorful midtones and keep the accent visible on dark panels.
export function swatch(data: Uint8ClampedArray) {
    const bins = new Map<number, number[]>();
    for (let i = 0; i < data.length; i += 4) {
        const r = data[i], g = data[i + 1], b = data[i + 2];
        const max = Math.max(r, g, b), min = Math.min(r, g, b);
        if (!data[i + 3] || max < 30 || min > 228) continue;
        const key = (r >> 5) * 64 + (g >> 5) * 8 + (b >> 5);
        const bin = bins.get(key) ?? [0, 0, 0, 0, 0];
        bin[0] += 1 + (max - min) / 24;
        bin[1] += r; bin[2] += g; bin[3] += b; bin[4]++;
        bins.set(key, bin);
    }
    const best = [...bins.values()].sort((a, b) => b[0] - a[0])[0];
    if (!best) return "#b5bdcc";
    const rgb = best.slice(1, 4).map(v => v / best[4]);
    const mix = Math.max(0, (155 - (rgb[0] * .21 + rgb[1] * .72 + rgb[2] * .07)) / 155) * .72;
    return "#" + rgb.map(v => Math.round(v + (255 - v) * mix).toString(16).padStart(2, "0")).join("");
}

export function useTheme(o: Options, url?: string) {
    const [color, setColor] = useState("#b5bdcc");
    useEffect(() => {
        if (!url || o.palette !== "Album") return;
        const image = new Image();
        image.crossOrigin = "anonymous";
        image.onload = () => {
            try {
                const canvas = document.createElement("canvas");
                canvas.width = canvas.height = 24;
                const ctx = canvas.getContext("2d")!;
                ctx.drawImage(image, 0, 0, 24, 24);
                setColor(swatch(ctx.getImageData(0, 0, 24, 24).data));
            } catch { setColor("#b5bdcc"); }
        };
        image.onerror = () => setColor("#b5bdcc");
        image.src = url;
        return () => { image.onload = image.onerror = null; };
    }, [url, o.palette]);
    const accent = o.palette === "Album" ? color : o.palette === "Custom" ? o.accent : "#1db954";
    return {
        ...(o.palette !== "Spotify" && { "--spotify": accent, "--vc-spotify-plus-green": accent }),
        "--scp-accent": accent, "--scp-tint": o.palette === "Custom" ? o.background : accent,
        "--scp-radius": o.radius + "px", "--scp-corners": o.corners + "px", "--scp-thickness": o.thickness + "px",
        "--scp-size": o.artwork === "Default" ? (o.layout === "Compact" ? "2.5em" : o.layout === "Expanded" ? "4.75em" : "3em")
            : o.artwork === "Small" ? "2.5em" : o.artwork === "Medium" ? "3.75em" : "5em",
        "--scp-corner": rows[0].filter(b => !o.hidden.includes(b)).length * 26 + 2 + "px"
    } as React.CSSProperties;
}

function adjustSlider(e: WheelEvent, update: typeof change) {
    const slider = e.target;
    if (!(slider instanceof HTMLInputElement) || slider.type !== "range" || slider.disabled || e.ctrlKey || !e.deltaY) return;
    const key = slider.dataset.option as keyof Options;
    if (typeof defaults[key] !== "number") return;
    e.preventDefault();
    e.stopPropagation();
    const value = slider.valueAsNumber;
    const step = Number(slider.step);
    const limit = key === "width" ? 225 : key === "height" ? 160 : 0;
    const first = Math.ceil(limit / step) * step;
    let next = value - Math.sign(e.deltaY) * step;
    if (limit && next < first) next = e.deltaY < 0 ? first : 0;
    next = Math.max(Number(slider.min), Math.min(Number(slider.max), next));
    if (value === next) return;
    slider.valueAsNumber = next;
    update({ [key]: next });
}

const connectionMessages: Record<string, string> = {
    connected: "Spotify desktop and the paired Spicetify extension are responding.",
    missing: "Applied extension missing. If Spotify updated, reapply your paired Spicetify setup, then reopen Spotify.",
    unreadable: "Cannot read the applied extension. Check Spotify installation permissions.",
    unpaired: "The extension has no valid pairing. Repeat the pairing step and reapply Spicetify.",
    busy: "Local bridge could not start on port 43829. Close duplicate Discord instances. Retrying automatically.",
    waiting: "Waiting for Spotify desktop. Open Spotify or restart it after pairing. If this persists, reapply Spicetify.",
    disabled: "Enable SpotifyControlsPlus and restart Discord.",
    unavailable: "Fully quit Discord from the system tray and reopen it to load the desktop helper."
};

function Connection() {
    const [open, setOpen] = useState(false);
    const [check, setCheck] = useState(0);
    const [result, setResult] = useState<ReturnType<typeof import("./native").connectionStatus>>();
    useEffect(() => {
        if (!open) return;
        let stopped = false;
        let timer: ReturnType<typeof setTimeout>;
        async function read(retry: boolean) {
            try {
                const native = VencordNative.pluginHelpers.SpotifyControlsPlus as PluginNative<typeof import("./native")>;
                const status = await native.connectionStatus(retry);
                if (!stopped) setResult(status);
            } catch {
                if (!stopped) setResult({ state: "unavailable", lastContact: 0, history: [] });
            }
            if (!stopped) timer = setTimeout(() => read(false), 5000);
        }
        void read(true);
        return () => { stopped = true; clearTimeout(timer); };
    }, [open, check]);
    return <details onToggle={e => setOpen(e.currentTarget.open)}>
        <summary>Connection</summary>
        {open && <>
            <small>Discord Spotify account · {SpotifyStore.playlistAccount?.() ? "Linked" : "Check Discord → Connections"}</small>
            <small>{result ? connectionMessages[result.state] : "Checking desktop connection…"}</small>
            {result && result.state !== "connected" && <small>Basic controls can still work on supported devices. Speaker controls and queue editing need the desktop connection.</small>}
            <button type="button" className="scp-reset" onClick={() => { setResult(undefined); setCheck(n => n + 1); }}>Check again</button>
            {!!result?.history.length && <small>Recent connection changes · {result.history.map(h => new Date(h.time).toLocaleTimeString() + " " + h.state).join(" · ")}</small>}
        </>}
    </details>;
}

export function Preferences() {
    // Keep edits local while the modal is open. Persist each patch immediately.
    const [o, setOptions] = useState<Options>({ ...defaults, ...settings.store.appearance });
    const [generation, resetInputs] = useState(0);
    function update(patch: Partial<Options>) {
        setOptions(previous => ({ ...previous, ...patch }));
        change(patch);
    }
    function reset() {
        settings.store.appearance = {};
        setOptions(defaults);
        resetInputs(n => n + 1);
    }
    const panel = React.useRef<HTMLDivElement>(null);
    useEffect(() => {
        const node = panel.current;
        const wheel = (e: WheelEvent) => adjustSlider(e, update);
        node?.addEventListener("wheel", wheel, { passive: false, capture: true });
        return () => node?.removeEventListener("wheel", wheel, true);
    }, []);

    const track = useStateFromStores([SpotifyStore], () => SpotifyStore.track);
    const url = track?.album?.image?.url;
    const style = useTheme(o, url);
    const toggle = (key: keyof Options, title: string) => <label>{title}
        <input type="checkbox" key={generation} defaultChecked={!!o[key]} onChange={e => update({ [key]: e.target.checked })} /></label>;
    const range = (key: keyof Options, title: string, min: number, max: number, unit = "px", step = 1) =>
        <label>{title}<span><input type="range" data-option={key} min={min} max={max} step={step} key={generation} defaultValue={Number(o[key])}
            onChange={e => update({ [key]: Number(e.target.value) })} />
        <output>{!o[key] && (key === "width" || key === "height") ? "Auto" : !o[key] && key === "idle" ? "Never" : String(key === "width" && o.width ? Math.max(225, o.width) : key === "height" && o.height ? Math.max(160,o.height) : o[key]) + unit}</output></span></label>;
    const select = (key: keyof Options, title: string, values: string[]) => <label>{title}
        <select value={String(o[key])} onChange={e => update({ [key]: e.target.value })}>{values.map(v => <option key={v}>{v}</option>)}</select></label>;
    const color = (key: keyof Options, title: string) => <label>{title}<input type="color" value={String(o[key])} onChange={e => update({ [key]: e.target.value })} /></label>;
    function move(button: string, by: number) {
        const order = [...o.order];
        const i = order.indexOf(button);
        [order[i], order[i + by]] = [order[i + by], order[i]];
        update({ order });
    }
    const keys = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789".split("");
    return <div ref={panel} className="scp-options">
        <div className="scp-demo" style={style} data-layout={o.layout}>
            <div className="scp-backdrop" data-blur={o.blur} data-tint={o.gradient}
                style={{ "--vc-spotify-plus-track-image": url ? "url(" + JSON.stringify(url) + ")" : "linear-gradient(135deg,#a877ff,#374351)" } as React.CSSProperties} />
            <div className="scp-demo-info">{url ? <img src={url} alt="" /> : <i>♫</i>}
                <div><strong>{track?.name || "Your song"}</strong><small>{track?.artists.map(a => a.name).join(", ") || "Artist"}</small></div>
            </div>
            <div className="scp-demo-bar" style={{ borderRadius: o.rounded ? 8 : 0 }} />
            <div className="scp-demo-controls">{o.order.filter(b => rows[1].includes(b) && !o.hidden.includes(b)).map(b =>
                <span key={b} title={b}>{["⤨","◀","▶","▶|","↻","◉"][rows[1].indexOf(b)]}</span>)}</div>
        </div>
        <small>Live preview · Changes save automatically. Click the cover for blur or Shift-click to enlarge.</small>
        <details><summary>Appearance</summary>
            {select("palette", "Colors", ["Spotify", "Album", "Custom"])}
            {o.palette === "Custom" && <>{color("accent","Accent")}{color("background","Gradient color")}</>}
            {toggle("gradient","Tint the player background")}{toggle("blur","Blur artwork behind the player")}
            {toggle("smooth","Fade between albums")}{toggle("bars","Animated playing indicator")}{toggle("scroll","Scroll long titles")}
            {select("artwork","Artwork size",["Default","Small","Medium","Large"])}
            {range("corners","Artwork corners",0,24)}{range("radius","Player corners",0,24)}
            {range("thickness","Progress bar",1,8)}{toggle("rounded","Round the progress bar")}
        </details>
        <details><summary>Layout and buttons</summary>
            {select("layout","Player layout",["Classic","Compact","Expanded"])}
            <small>Choose visible controls and move them within each row.</small>
            {rows.map((row, n) => <div key={n} className="scp-group">{o.order.filter(b => row.includes(b)).map((b,i) =>
                <div className="scp-order" key={b}><label><input type="checkbox" key={generation} defaultChecked={!o.hidden.includes(b)}
                    onChange={e => update({ hidden: e.target.checked ? o.hidden.filter(x => x !== b) : [...o.hidden,b] })} />{b}</label>
                    <button disabled={!i} aria-label={"Move " + b + " left"} onClick={() => move(b,-1)}>←</button>
                    <button disabled={i === row.length - 1} aria-label={"Move " + b + " right"} onClick={() => move(b,1)}>→</button></div>)}</div>)}
            {range("width","Menu width",0,600,"px",20)}{range("height","Menu height limit",0,760,"px",20)}{range("queueRows","Visible queue rows",2,15,"")}
            {toggle("rememberMenu","Remember playlist and search in this session")}
        </details>
        <details><summary>Playback and shortcuts</summary>
            {toggle("wheel","Scroll over volume to adjust")}{range("step","Volume step",1,20,"%")}
            {toggle("preview","Show time on seek hover")}{toggle("remaining","Show remaining time")}
            {range("idle","Collapse after pausing",0,60," min")}{range("queueHover","Queue hover delay",0,1500," ms",50)}
            {range("closeDelay","Queue close delay",0,1500," ms",50)}{toggle("middle","Middle-click songs to queue next")}
            {toggle("shortcuts","Keyboard shortcuts in Discord")}
            {o.shortcuts && <><small>Use Ctrl + Alt and the selected key outside text fields. Choose distinct keys.</small>
                {select("playKey","Play / pause",keys)}{select("prevKey","Previous",keys)}{select("nextKey","Next",keys)}
                {new Set([o.playKey,o.prevKey,o.nextKey]).size < 3 && <small>Duplicate shortcuts are disabled.</small>}</>}
        </details>
        <details><summary>Lyrics</summary>
            {toggle("lyrics","Open lyrics on title hover")}{range("hover","Title hover delay",0,1500," ms",50)}
            {range("font","Text size",12,42)}{range("spacing","Line padding",0,24)}{toggle("center","Center lines")}
            {range("opacity","Background opacity",30,100,"%")}{toggle("solid","Use a solid background")}{o.solid && color("lyricColor","Lyrics background")}
            {select("highlight","Current line",["Classic","Accent","White","Underline"])}
            {toggle("past","Hide past lines while following")}{select("follow","Scrolling",["Smooth","Instant","Slow"])}
            {range("offset","Timing offset",-5000,5000," ms",50)}<small>Positive offsets highlight lines earlier.</small>
            {toggle("remember","Remember window size and position")}
        </details>
        <details><summary>Track information</summary>
            {toggle("device","Active device")}{toggle("album","Playlist or album")}{toggle("upcoming","Next song")}
            {toggle("year","Release year")}{toggle("explicit","Explicit badge")}{toggle("percent","Volume percentage")}
        </details>
        {typeof IS_DISCORD_DESKTOP !== "undefined" && IS_DISCORD_DESKTOP && <Connection />}
        <details><summary>Liked songs</summary><HeartSettings /></details>
        <button className="scp-reset" onClick={reset}>Reset customizations</button>
        <small>Privacy rules, playlist and original plugin options stay unchanged.</small>
    </div>;
}

