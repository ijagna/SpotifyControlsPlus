/*
 * Vencord, a Discord client mod
 * SPDX-License-Identifier: GPL-3.0-or-later
 */
import { sleep } from "@utils/misc";
import type { PluginNative } from "@utils/types";
import { React, showToast, useEffect, useRef, useState, useStateFromStores } from "@webpack/common";

import { settings } from ".";
import { Playlist, SpotifyStore } from "./SpotifyStore";

type Destination = Pick<Playlist, "id" | "name">;
const changed = "vc-spotify-plus-playlist-changed";
let cache: { account: string; id: string; version: string; tracks: Set<string>; } | undefined;
let generation = 0;

export function playlistChanged() {
    cache = undefined;
    generation++;
    window.dispatchEvent(new Event(changed));
}

function checkAccount(account: string) {
    if (!account || account !== SpotifyStore.playlistAccount()) throw new Error("Spotify account changed.");
}

async function contains(account: string, id: string, uri: string, signal?: AbortSignal) {
    const start = generation;
    const check = () => {
        signal?.throwIfAborted();
        checkAccount(account);
        if (start !== generation) throw new Error("Playlist changed. Try again.");
    };
    check();
    const meta = await SpotifyStore._call("get", "https://api.spotify.com/v1/playlists/" + encodeURIComponent(id), {
        query: { fields: "snapshot_id" }
    }).catch((e: any) => {
        if (![400, 403, 404].includes(e?.status)) throw e;
        return null;
    });
    check();
    const version: string = meta?.body?.snapshot_id;
    if (version && cache?.account === account && cache.id === id && cache.version === version)
        return cache.tracks.has(uri);

    const tracks = new Set<string>();
    let offset = 0;
    for (;;) {
        check();
        const page = await SpotifyStore.fetchPlaylistTracks(id, offset);
        check();
        for (const t of page.tracks) tracks.add(t.uri);
        if (!page.hasMore) break;
        if (page.nextOffset <= offset) throw new Error("Invalid playlist page");
        offset = page.nextOffset;
        await sleep(150);
    }
    if (version) cache = { account, id, version, tracks };
    return tracks.has(uri);
}

async function save(account: string, dest: Destination, uri: string, liked: boolean) {
    const native = VencordNative.pluginHelpers.SpotifyControlsPlus as PluginNative<typeof import("./native")>;
    checkAccount(account);
    const status = await native.playlistAction(account, "status");
    checkAccount(account);
    if (status.error) throw new Error(status.error);
    if (!status.connected) {
        const login = await native.playlistAction(account, "connect");
        if (!login.connected) throw new Error(login.error || "Connect Spotify first.");
    }
    if (await contains(account, dest.id, uri) === liked) return;
    checkAccount(account);
    const result = await native.playlistAction(account, liked ? "add" : "remove", dest.id, uri);
    if (result.error || !result.connected) throw new Error(result.error || "Reconnect Spotify.");
    playlistChanged();
}

function Picker({ account, choose, close, title }: {
    account: string;
    choose(p: Destination): Promise<void>;
    close(): void;
    title?: string;
}) {
    const dialog = useRef<HTMLDialogElement>(null);
    const [lists, setLists] = useState<Playlist[]>([]);
    const [message, setMessage] = useState("Loading playlists…");
    const [busy, setBusy] = useState(false);
    useEffect(() => {
        const controller = new AbortController();
        const node = dialog.current!;
        node.showModal();
        SpotifyStore.fetchPlaylists(controller.signal).then(all => {
            const editable = all.filter(p => !p.owner?.id || p.owner.id === account || p.collaborative);
            setLists(editable);
            setMessage(editable.length ? "" : "No editable playlists found. Create one in Spotify first.");
        }).catch(() => { if (!controller.signal.aborted) setMessage("Couldn't load playlists. Reopen to retry."); });
        return () => {
            controller.abort();
            node.close();
        };
    }, []);
    async function select({ id, name }: Destination) {
        setBusy(true);
        setMessage("Saving…");
        try {
            checkAccount(account);
            await choose({ id, name });
            close();
        } catch (e: any) {
            setMessage(e?.status ? "Couldn't access this playlist. Check Spotify and retry." : e.message);
            setBusy(false);
        }
    }
    return <dialog className="vc-heart-picker" aria-label="Choose liked songs playlist" ref={dialog}
        onCancel={e => { e.preventDefault(); if (!busy) close(); }}>
        <div className="vc-spotify-plus-browser-header">
            <strong className="vc-spotify-plus-browser-title">Liked songs playlist</strong>
            <button className="vc-spotify-plus-button" disabled={busy} aria-label="Close" onClick={close}>×</button>
        </div>
        <p>{title ? "Save “" + title + "” and future likes to…" : "Choose where the heart saves songs. Existing songs stay in their playlists."}</p>
        {message && <p role="status">{message}</p>}
        {lists.map(p => <button key={p.id} disabled={busy} className="vc-spotify-plus-browser-row" onClick={() => select(p)}>
            {p.images?.[0]?.url && <img alt="" className="vc-spotify-plus-browser-art" src={p.images[0].url} />}
            <span className="vc-spotify-plus-browser-row-title">{p.name}</span>
        </button>)}
    </dialog>;
}

function useDestination() {
    const account = useStateFromStores([SpotifyStore], () => SpotifyStore.playlistAccount());
    const { heartPlaylists } = settings.use(["heartPlaylists"]);
    const dest = heartPlaylists[account];
    function remember(p: Destination) {
        checkAccount(account);
        settings.store.heartPlaylists = { ...settings.plain.heartPlaylists, [account]: { id: p.id, name: p.name } };
    }
    return { account, dest, remember };
}

export function HeartSettings() {
    const { account, dest, remember } = useDestination();
    const [open, setOpen] = useState(false);
    return <div style={{ color: "var(--text-default)" }}>
        <strong>Liked songs playlist</strong>
        <button className="vc-spotify-plus-browser-row" disabled={!account} onClick={() => setOpen(true)}>
            {account ? (dest?.name ?? "Choose playlist") + " ›" : "Open Spotify to choose a playlist"}
        </button>
        {open && <Picker account={account} close={() => setOpen(false)} choose={async p => remember(p)} />}
    </div>;
}

export function Heart() {
    const { account, dest, remember } = useDestination();
    const track = useStateFromStores([SpotifyStore], () => SpotifyStore.track);
    const uri = "spotify:track:" + track?.id;
    const [picker, setPicker] = useState<{ uri: string; title: string; account: string; } | null>(null);
    const [busy, setBusy] = useState(false);
    const [status, setStatus] = useState<{ key: string; liked?: boolean; }>();
    const [refresh, update] = useState(0);
    const key = JSON.stringify([account, dest?.id, uri]);
    const valid = !!account && !track?.isLocal && /^spotify:track:[a-zA-Z0-9]{22}$/.test(uri);
    const liked = status?.key === key ? status.liked : undefined;
    useEffect(() => {
        if (!valid || !dest || busy) return;
        const controller = new AbortController();
        const reload = () => update(n => n + 1);
        const timer = setTimeout(() => {
            contains(account, dest.id, uri, controller.signal)
                .then(value => { if (!controller.signal.aborted) setStatus({ key, liked: value }); })
                .catch(() => { if (!controller.signal.aborted) setStatus({ key }); });
        }, 200);
        const interval = setInterval(() => { if (!document.hidden) reload(); }, 60000);
        window.addEventListener(changed, reload);
        window.addEventListener("focus", reload);
        return () => {
            controller.abort();
            clearTimeout(timer);
            clearInterval(interval);
            window.removeEventListener(changed, reload);
            window.removeEventListener("focus", reload);
        };
    }, [key, refresh, busy, valid]);

    async function click() {
        if (!track || !valid || busy) return;
        if (!dest) return setPicker({ uri, title: track.name, account });
        if (liked == null) {
            update(n => n + 1);
            showToast({ text: "Checking playlist. If unavailable, check SpotifyControlsPlus settings." });
            return;
        }
        setBusy(true);
        try {
            await save(account, dest, uri, !liked);
            setStatus({ key, liked: !liked });
            showToast({ text: (liked ? "Removed from " : "Saved to ") + dest.name });
        } catch (e: any) {
            showToast({ text: e?.status ? "Check playlist access in SpotifyControlsPlus settings." : e?.message || "Couldn’t update playlist." });
        } finally {
            setBusy(false);
        }
    }
    const label = !valid ? "Unavailable for this song" : !dest ? "Choose liked songs playlist"
        : liked == null ? "Check liked songs playlist" : (liked ? "Remove from " : "Save to ") + dest.name;
    return <>
        <button className="vc-spotify-plus-heart" disabled={!valid || busy || (!!dest && status?.key !== key)}
            aria-label={label} title={label} aria-pressed={!!liked} onClick={click}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill={liked ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2" aria-hidden>
                <path d="M12 21 3.6 12.6C-2 6.9 5.8-.5 12 5.5 18.2-.5 26 6.9 20.4 12.6Z" />
            </svg>
        </button>
        {picker && !dest && picker.account === account && <Picker account={account} title={picker.title} close={() => setPicker(null)}
            choose={async p => {
                await save(account, p, picker.uri, true);
                remember(p);
                showToast({ text: "Liked songs will save to " + p.name });
            }} />}
    </>;
}
