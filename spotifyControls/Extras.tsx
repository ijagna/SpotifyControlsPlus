/*
 * SpotifyControlsPlus for Vencord
 * SPDX-License-Identifier: GPL-3.0-or-later
 */
import { React, showToast, useEffect, useRef, useState, useStateFromStores } from "@webpack/common";

import type { PluginNative } from "@utils/types";
import { settings } from ".";
import { Options, rows, useOptions } from "./Appearance";
import { PlaylistTrack, SpotifyStore, Track } from "./SpotifyStore";

export function Ordered({ row, children }: { row: number; children: React.ReactNode; }) {
    const o = useOptions();
    const buttons = React.Children.toArray(children);
    return <>{o.order.map(name => {
        const i = rows[row].indexOf(name);
        if (i < 0 || o.hidden.includes(name)) return null;
        return <React.Fragment key={name}>{buttons[i]}</React.Fragment>;
    })}</>;
}

export function middleClick(e: React.MouseEvent, song: PlaylistTrack) {
    if (e.button !== 1 || !settings.store.appearance?.middle || !song.uri.startsWith("spotify:track:")) return;
    e.preventDefault();
    e.stopPropagation();
    SpotifyStore.editQueue("next", song)
        .then(() => showToast({ text: "Queued next: " + song.name, variant: "success" }))
        .catch(() => showToast({ text: "Queue change unconfirmed. Check Spotify." }));
}

export function useHotkeys(o: Options, active: boolean) {
    useEffect(() => {
        if (!active || !o.shortcuts) return;
        function onKey(e: KeyboardEvent) {
            if (e.defaultPrevented || e.repeat || e.isComposing || !e.ctrlKey || !e.altKey || e.shiftKey || e.metaKey
                || (e.target as HTMLElement)?.closest?.("input,textarea,select,[contenteditable=true],[role=textbox],[role=dialog]")) return;
            const keys = [o.playKey, o.prevKey, o.nextKey];
            const key = e.key.toUpperCase();
            if (keys.filter(k => k === key).length !== 1) return;
            e.preventDefault();
            if (key === o.playKey) SpotifyStore.setPlaying(!SpotifyStore.isPlaying);
            if (key === o.prevKey) {
                if (settings.store.previousButtonRestartsTrack && SpotifyStore.position > 3000) SpotifyStore.seek(0);
                else SpotifyStore.prev();
            }
            if (key === o.nextKey) SpotifyStore.next().catch(SpotifyStore.reportError);
        }
        document.addEventListener("keydown", onKey);
        return () => document.removeEventListener("keydown", onKey);
    }, [active, o.shortcuts, o.playKey, o.prevKey, o.nextKey]);
}

export function Marquee({ children }: { children: React.ReactNode; }) {
    const ref = useRef<HTMLSpanElement>(null);
    useEffect(() => {
        const el = ref.current;
        if (!el?.parentElement) return;
        let anim: Animation | undefined;
        const observer = new ResizeObserver(() => {
            anim?.cancel();
            const distance = el.scrollWidth - (el.parentElement?.clientWidth ?? 0);
            if (distance <= 2 || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
            const end = "translateX(-" + distance + "px)";
            anim = el.animate([{ transform: "none" }, { transform: "none", offset: .18 },
                { transform: end, offset: .88 }, { transform: end }],
            { duration: 2400 + distance * 35, iterations: Infinity, direction: "alternate" });
        });
        observer.observe(el);
        observer.observe(el.parentElement);
        return () => { anim?.cancel(); observer.disconnect(); };
    }, []);
    return <span style={{ display: "inline-block", width: "max-content" }} ref={ref}>{children}</span>;
}

export function Details({ track }: { track: Track; }) {
    const o = useOptions();
    const device = useStateFromStores([SpotifyStore], () => SpotifyStore.device?.name);
    const context = useStateFromStores([SpotifyStore], () => SpotifyStore.details?.id === track.id ? SpotifyStore.details : null);
    const [playlist, setPlaylist] = useState("");
    const [upcoming, setUpcoming] = useState("");
    useEffect(() => {
        setPlaylist("");
        const id = /^spotify:playlist:([a-zA-Z0-9]{22})$/.exec(context?.uri ?? "")?.[1];
        if (!o.album || !id) return;
        let live = true;
        SpotifyStore._call("get", "https://api.spotify.com/v1/playlists/" + id, { query: { fields: "name" } })
            .then(r => { if (live) setPlaylist(r.body?.name ?? ""); }).catch(() => {});
        return () => { live = false; };
    }, [o.album, context?.uri]);
    useEffect(() => {
        setUpcoming("");
        if (!o.upcoming) return;
        let live = true, reading = false;
        let stamp = -1;
        let retryAt = 0;
        let mismatches = 0;
        const read = async () => {
            if (!live || reading || Date.now() < retryAt) return;
            reading = true;
            try {
                const serial = IS_DISCORD_DESKTOP ? await (VencordNative.pluginHelpers.SpotifyControlsPlus as PluginNative<typeof import("./native")>)?.getQueueSerial?.() : 0;
                if (!live || stamp === (serial ?? 0)) return;
                const q = await SpotifyStore.liveQueue();
                if (!live) return;
                if (q.current !== "spotify:track:" + track.id) {
                    retryAt = Date.now() + Math.min(30000, 5000 * ++mismatches);
                    setUpcoming("");
                    return;
                }
                mismatches = 0;
                stamp = serial ?? 0;
                setUpcoming(q.items[0]?.name ?? "");
            } catch (e: any) {
                retryAt = Math.max(Date.now() + 10000, e?.retryAt ?? 0);
                if (live) setUpcoming("");
            }
            finally { reading = false; }
        };
        void read();
        const timer = setInterval(read, 2500);
        return () => { live = false; clearInterval(timer); };
    }, [track.id, o.upcoming]);
    const text = [o.device && device, o.album && (playlist || track.album?.name), o.year && context?.year,
        o.explicit && context?.explicit && "Explicit", o.upcoming && upcoming && "Next · " + upcoming].filter(Boolean).join("  ·  ");
    return text ? <div className="scp-detail" title={text}>{text}</div> : null;
}

