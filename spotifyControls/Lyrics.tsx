/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { React, ReactDOM, useEffect, useRef, useState } from "@webpack/common";

import { change, useOptions, useTheme } from "./Appearance";
import { SpotifyStore, Track } from "./SpotifyStore";

interface RecordData {
    syncedLyrics?: string;
    plainLyrics?: string;
    instrumental?: boolean;
}

const cache = new Map<string, RecordData>();

function parseLines(input: string) {
    return input.split(/\r?\n/).flatMap(row => {
        const stamps = /\[(\d+):(\d{2})(?:\.(\d+))?\]/g;
        const text = row.replace(stamps, "").trim() || "♪";
        return Array.from(row.matchAll(stamps)).filter(m => Number(m[2]) < 60).map(([, min, sec, frac]) => ({
            ms: (+min * 60 + +sec) * 1000 + Number((frac ?? "").padEnd(3, "0").slice(0, 3)),
            text
        }));
    }).sort((a, b) => a.ms - b.ms);
}

function Sheet({ track }: { track: Track; }) {
    const o = useOptions();
    const [data, setData] = useState<RecordData>();
    const [error, setError] = useState("");
    const [attempt, setAttempt] = useState(0);
    const [current, setCurrent] = useState(-1);
    const [manual, setManual] = useState(false);
    const resume = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const list = useRef<HTMLDivElement>(null);
    const lines = React.useMemo(() => parseLines(data?.syncedLyrics ?? ""), [data]);

    useEffect(() => {
        const params = new URLSearchParams({
            track_name: track.name,
            artist_name: track.artists[0]?.name ?? "",
            album_name: track.album?.name ?? "",
            duration: String(Math.round(track.duration / 1000))
        });
        const key = params.toString();
        const hit = cache.get(key);
        if (hit) {
            setData(hit);
            return;
        }
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 15000);
        let closed = false;
        setError("");
        fetch("https://lrclib.net/api/get?" + key, {
            signal: controller.signal, credentials: "omit", referrerPolicy: "no-referrer"
        }).then(async response => {
            if (response.status === 404) return {};
            if (!response.ok) throw new Error();
            return await response.json() as RecordData;
        }).then(result => {
            if (closed) return;
            if (!Object.keys(result).length) { setData(result); return; }
            if (cache.size >= 60) cache.delete(cache.keys().next().value!);
            cache.set(key, result);
            setData(result);
        }).catch(() => {
            if (!closed) setError("Couldn't reach LRCLIB.");
        }).finally(() => clearTimeout(timeout));
        return () => {
            closed = true;
            controller.abort();
            clearTimeout(timeout);
        };
    }, [attempt]);

    useEffect(() => {
        if (!lines.length) return;
        const tick = () => {
            const position = SpotifyStore.position + o.offset;
            let i = lines.length - 1;
            while (i >= 0 && lines[i].ms > position) i--;
            setCurrent(i);
        };
        tick();
        const interval = setInterval(tick, 200);
        return () => {
            clearInterval(interval);
        };
    }, [lines, o.offset]);
    useEffect(() => () => clearTimeout(resume.current), []);

    useEffect(() => {
        const box = list.current;
        const row = box?.children[Math.max(current, 0)] as HTMLElement;
        if (!box || !row || manual || !lines.length) return;
        let frame = 0;
        const center = () => {
            cancelAnimationFrame(frame);
            const top = row.offsetTop - (box.clientHeight - row.offsetHeight) / 2;
            if (matchMedia("(prefers-reduced-motion: reduce)").matches || o.follow !== "Slow") {
                box.scrollTo({ top, behavior: o.follow === "Smooth" && !matchMedia("(prefers-reduced-motion: reduce)").matches ? "smooth" : "auto" });
                return;
            }
            const start = performance.now(), from = box.scrollTop;
            const step = (now: number) => {
                const t = Math.min(1, (now - start) / 720);
                box.scrollTop = from + (top - from) * t * t * (3 - 2 * t);
                if (t < 1) frame = requestAnimationFrame(step);
            };
            frame = requestAnimationFrame(step);
        };
        center();
        const observer = new ResizeObserver(center);
        observer.observe(box);
        return () => { cancelAnimationFrame(frame); observer.disconnect(); };
    }, [current, manual, lines, o.follow, o.font, o.spacing]);

    function pauseFollow() {
        if (!lines.length) return;
        setManual(true);
        clearTimeout(resume.current);
        resume.current = setTimeout(() => setManual(false), 5000);
    }

    return <>
        <div ref={list} className="vc-lyric-lines" onWheel={pauseFollow} onTouchMove={pauseFollow}
            onMouseDown={e => { if (e.target === list.current) pauseFollow(); }}>
            {error ? <div>{error} <button onClick={() => setAttempt(n => n + 1)}>Retry</button></div>
                : !data ? "Finding lyrics…"
                    : data.instrumental ? "♪ Instrumental"
                        : lines.length ? lines.map(({ ms, text }, i) => (
                            <button key={i} className="vc-lyric-line" aria-current={current === i} style={o.past && !manual && i < current ? { visibility: "hidden" } : undefined}
                                onClick={() => {
                                    setManual(false);
                                    SpotifyStore.seek(Math.max(0, Math.min(track.duration, ms - o.offset)));
                                }}>{text}</button>
                        )) : <div style={{ whiteSpace: "pre-wrap" }}>{data.plainLyrics || "No lyrics found for this recording."}</div>}
        </div>
        <footer>
            {manual ? <button onClick={() => setManual(false)}>Back to current line</button>
                : lines.length ? "Synced lyrics" : data?.plainLyrics ? "Plain lyrics" : "Lyrics"}
            <span>LRCLIB</span>
        </footer>
    </>;
}

type Box = Pick<DOMRect, "left" | "top" | "width" | "height">;

function adjustBox(box: Box, edge = "", dx = 0, dy = 0): Box {
    const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
    const width = clamp(box.width, 220, innerWidth);
    const height = clamp(box.height, 180, innerHeight);
    const left = clamp(box.left + (edge ? 0 : dx), 0, innerWidth - width);
    const top = clamp(box.top + (edge ? 0 : dy), 0, innerHeight - height);
    const right = left + width;
    const bottom = top + height;
    const x = edge.includes("w") ? clamp(left + dx, 0, Math.max(0, right - 220)) : left;
    const y = edge.includes("n") ? clamp(top + dy, 0, Math.max(0, bottom - 180)) : top;
    return {
        left: x, top: y,
        width: edge.includes("e") ? clamp(width + dx, 220, innerWidth - left) : right - x,
        height: edge.includes("s") ? clamp(height + dy, 180, innerHeight - top) : bottom - y
    };
}

export function useLyrics(track: Track) {
    const o = useOptions();
    const [open, setOpen] = useState(false);
    const theme = useTheme(o, open ? track.album?.image?.url : undefined);
    const [pinned, setPinned] = useState(false);
    const [style, setStyle] = useState<React.CSSProperties>({});
    const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const custom = useRef<Box | null>(null);
    const drag = useRef<{ id: number; x: number; y: number; box: Box; edge: string; } | null>(null);
    const reset = useRef(() => {});
    function start(e: React.PointerEvent<HTMLElement>, edge = "") {
        if (e.button !== 0 || !e.isPrimary || (e.target as Element).closest("button")) return;
        const box = e.currentTarget.parentElement!.getBoundingClientRect();
        clearTimeout(timer.current);
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { box, edge, id: e.pointerId, x: e.clientX, y: e.clientY };
    }
    function move(e: React.PointerEvent) {
        const d = drag.current;
        if (!d || d.id !== e.pointerId) return;
        const dx = e.clientX - d.x;
        const dy = e.clientY - d.y;
        if (!custom.current && Math.hypot(dx, dy) < 3) return;
        setPinned(true);
        custom.current = adjustBox(d.box, d.edge, dx, dy);
        setStyle(custom.current);
    }
    function close() {
        drag.current = null;
        if (!o.remember) custom.current = null;
        clearTimeout(timer.current);
        setPinned(false);
        setOpen(false);
    }
    function enter() {
        clearTimeout(timer.current);
        if (!open) timer.current = setTimeout(() => setOpen(true), o.hover);
    }
    function leave() {
        clearTimeout(timer.current);
        if (!pinned && !drag.current) timer.current = setTimeout(close, 420);
    }
    useEffect(() => () => clearTimeout(timer.current), []);
    React.useLayoutEffect(() => {
        if (!open) return;
        if (!o.lyrics) { close(); return; }
        if (o.remember && o.box && !custom.current) custom.current = o.box;
        const player = document.getElementById("vc-spotify-plus-player");
        if (!player) return;
        function place() {
            if (custom.current) {
                custom.current = adjustBox(custom.current);
                setStyle(custom.current);
                return;
            }
            const rect = player!.getBoundingClientRect();
            setStyle({ left: rect.left, width: rect.width, bottom: innerHeight - rect.top + 8, maxHeight: Math.max(100, rect.top - 16) });
        }
        function key(e: KeyboardEvent) {
            if (e.key === "Escape") close();
        }
        reset.current = () => {
            custom.current = null;
            change({ box: null });
            place();
        };
        place();
        const observer = new ResizeObserver(place);
        observer.observe(player);
        window.addEventListener("resize", place);
        document.addEventListener("keydown", key);
        return () => {
            observer.disconnect();
            window.removeEventListener("resize", place);
            document.removeEventListener("keydown", key);
        };
    }, [open, o.lyrics]);
    const panel = open && ReactDOM.createPortal(
        <section className="vc-lyric-panel" aria-label="Lyrics" data-highlight={o.highlight} style={{
                ...theme, ...style, "--scp-font": o.font + "px", "--scp-space": o.spacing + "px", "--scp-align": o.center ? "center" : "left",
                "--scp-opacity": o.opacity / 100, backgroundColor: "color-mix(in srgb," + (o.solid ? o.lyricColor : "#20232d") + " " + o.opacity + "%,transparent)"
            } as React.CSSProperties} onMouseEnter={enter} onMouseLeave={leave}
            onPointerMove={move} onLostPointerCapture={() => { if (drag.current && o.remember && custom.current) change({ box: custom.current }); drag.current = null; }}>
            {!o.solid && track.album?.image?.url && <img src={track.album.image.url} alt="" />}
            <header onPointerDown={e => start(e)} title="Drag to move lyrics">
                <strong title={track.name}>{track.name}<small>{track.artists.map(a => a.name).join(", ")}</small></strong>
                {custom.current && <button title="Reset size and position" aria-label="Reset size and position" onClick={() => reset.current()}>↺</button>}
                <button aria-label={pinned ? "Unpin lyrics" : "Pin lyrics"} title={pinned ? "Unpin" : "Pin"}
                    aria-pressed={pinned} onClick={() => setPinned(!pinned)}>
                    <svg width="18" height="18" viewBox="0 0 24 24" fill={pinned ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2">
                        <path d="M6 3h12l-2 3v5l3 4H5l3-4V6zM12 15v7" />
                    </svg>
                </button>
                <button aria-label="Close lyrics" onClick={close}>×</button>
            </header>
            <Sheet key={track.id || track.name} track={track} />
            {["n", "s", "e", "w", "nw", "ne", "sw", "se"].map(edge => (
                <div key={edge} className="vc-lyric-grip" data-edge={edge} style={{ cursor: edge + "-resize" }}
                    onPointerDown={e => start(e, edge)} />
            ))}
        </section>, document.body);
    return { enter, leave, panel };
}
