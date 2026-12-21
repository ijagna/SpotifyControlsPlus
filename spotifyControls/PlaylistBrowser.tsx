/*
 * Vencord, a Discord client mod
 * Copyright (c) 2026 Vendicated and contributors
 * SPDX-License-Identifier: GPL-3.0-or-later
 */

import { plugins } from "@api/PluginManager";
import { MainSettingsIcon } from "@components/Icons";
import { openPluginModal } from "@components/settings";
import { classNameFactory } from "@utils/css";
import { copyWithToast, insertTextIntoChatInputBox } from "@utils/discord";
import { classes, sleep } from "@utils/misc";
import type { PluginNative } from "@utils/types";
import { React, ReactDOM, showToast, Tooltip, useEffect, useRef, useState, useStateFromStores } from "@webpack/common";

import { settings } from ".";
import { useOptions, useTheme } from "./Appearance";
import { middleClick, Ordered } from "./Extras";
import { Devices } from "./Devices";
import { playlistChanged } from "./Heart";
import { options } from "./Privacy";
import { Album, Playlist, PlaylistTrack, SpotifyStore, TrackPage } from "./SpotifyStore";

const cl = classNameFactory("vc-spotify-plus-");

function Icon({ d, className }: { d: string; className?: string; }) {
    return (
        <svg className={className} width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
            <path d={d} />
        </svg>
    );
}

const LIST_PATH = "M15 6H3v2h12V6zm0 4H3v2h12v-2zM3 16h8v-2H3v2zM17 6v8.18c-.31-.11-.65-.18-1-.18-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3V8h3V6h-5z";
const SEARCH_PATH = "M15.5 14h-.79l-.28-.27A6.471 6.471 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z";
const PLAY_PATH = "M8 5v14l11-7z";
const BACK_PATH = "M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20v-2z";

const NO_DEVICE = "No Spotify device found. Is the Spotify app running?";

type Mode = "devices" | "actions" | "playlists" | "search" | "queue";

type Queue = Awaited<ReturnType<typeof SpotifyStore.fetchQueue>>;

function UpNext() {
    const track = useStateFromStores([SpotifyStore], () => SpotifyStore.track?.id);
    const [queue, setQueue] = useState<Queue | null>(null);
    const [error, setError] = useState("");
    const [busy, setEditing] = useState(false);
    const drag = useRef<{ pointer: number; source: number; x: number; y: number; list: HTMLElement; } | null>(null);
    const suppressClick = useRef(false);
    const scroll = useRef<ReturnType<typeof setInterval> | undefined>(undefined);
    const [line, setLine] = useState<number | null>(null);

    function clearDrag() {
        clearInterval(scroll.current);
        drag.current = null;
        setLine(null);
    }

    useEffect(() => () => clearInterval(scroll.current), []);

    function destination() {
        const d = drag.current;
        if (!d) return -1;
        const bounds = d.list.getBoundingClientRect();
        if (d.x < bounds.left || d.x > bounds.right || d.y < bounds.top || d.y > bounds.bottom) return -1;
        return Array.from(d.list.children).findIndex(el => {
            const rect = el.getBoundingClientRect();
            return d.y >= rect.top && d.y < rect.bottom;
        });
    }

    function highlight() {
        const d = drag.current;
        if (!d) return;
        const target = destination();
        setLine(target < 0 ? null : target + Number(target > d.source));
    }

    async function edit(song: PlaylistTrack, anchor?: PlaylistTrack, after = false) {
        if (busy) return;
        setEditing(true);
        try {
            await SpotifyStore.editQueue(anchor ? "move" : "jump", song, anchor, after);
            await sleep(250);
        } catch {
            showToast({ text: "Queue change unconfirmed. Check Spotify before retrying." });
        } finally {
            setEditing(false);
        }
    }
    const [refresh, setRefresh] = useState(0);


    useEffect(() => {
        if (busy) return;
        let cancelled = false;
        let reading = false;
        let serial = -1;
        let retryAt = 0;
        let failures = 0;
        let failedStamp: number | undefined;
        const native = IS_DISCORD_DESKTOP ? VencordNative.pluginHelpers.SpotifyControlsPlus as PluginNative<typeof import("./native")> : undefined;
        async function refreshQueue() {
            if (reading || cancelled || drag.current) return;
            reading = true;
            try {
                const stamp = await native?.getQueueSerial?.().catch(() => undefined);
                if (cancelled || (serial >= 0 && (stamp == null || stamp === serial))) return;
                if (stamp === failedStamp && Date.now() < retryAt) return;
                failedStamp = stamp;
                const q = await SpotifyStore.liveQueue();
                failures = retryAt = 0;
                if (cancelled || drag.current) return;
                serial = stamp ?? 0;
                setQueue(q);
                setError("");
            } finally {
                reading = false;
            }
        }
        const update = () => refreshQueue()
            .catch(e => {
                retryAt = Math.max(e?.retryAt ?? 0, Date.now() + Math.min(30000, 1500 * 2 ** Math.min(5, failures++)));
                if (!cancelled && !drag.current) {
                    serial = -1;
                    setQueue(null);
                    setError("Couldn't load queue. Try refreshing.");
                }
            });
        update();
        const timer = setInterval(update, 550);
        return () => { cancelled = true; clearInterval(timer); };
    }, [track, refresh, busy]);


    return (
        <>
            <div className={cl("browser-header")}>
                <span className={cl("browser-title")}>Up next</span>
                <button disabled={busy} className={cl("button")} aria-label="Refresh queue" onClick={() => {
                    setError("");
                    setRefresh(n => n + 1);
                }}>
                    <Icon d="M17.65 6.35A8 8 0 1 0 20 12h-2a6 6 0 1 1-1.76-4.24L13 11h8V3z" />
                </button>
            </div>
            {error && <div role="alert" className={cl("browser-note")}>{error}</div>}
            {!error && !queue && <div className={cl("browser-note")}>Loading…</div>}
            {queue?.items.length === 0 && <div className={cl("browser-note")}>Nothing queued</div>}
            <div className={classes(cl("browser-list"), cl("queue-list"))}>
                {queue?.items.map((item, i) => (
                    <button key={item?.entry?.uid ?? i} className={cl("browser-row")} disabled={busy || !item?.uri}
                        title={item?.entry ? "Play now · Drag to reorder" : "Direct jump unavailable. Refresh the queue with Spotify desktop open."}
                        draggable={false}
                        style={{
                            cursor: item?.entry ? (line == null ? "grab" : "grabbing") : undefined,
                            touchAction: item?.entry ? "none" : undefined,
                            opacity: line != null && drag.current?.source === i ? 0.55 : undefined,
                            boxShadow: line === i ? "inset 0 2px var(--scp-accent)" : line === queue.items.length && i === line - 1 ? "inset 0 -2px var(--scp-accent)" : undefined
                        }}
                        onPointerDown={e => {
                            if (e.button || !e.isPrimary || busy) return;
                            suppressClick.current = false;
                            const list = e.currentTarget.parentElement;
                            if (!item?.entry || !list) return;
                            e.currentTarget.setPointerCapture(e.pointerId);
                            drag.current = { pointer: e.pointerId, source: i, x: e.clientX, y: e.clientY, list };
                        }}
                        onPointerMove={e => {
                            const d = drag.current;
                            if (!d || d.pointer !== e.pointerId) return;
                            if (!suppressClick.current) {
                                if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 5) return;
                                suppressClick.current = true;
                                scroll.current = setInterval(() => {
                                    const rect = d.list.getBoundingClientRect();
                                    if (d.x < rect.left || d.x > rect.right || d.y < rect.top || d.y > rect.bottom) return;
                                    const speed = d.y < rect.top + 14 ? -7 : d.y > rect.bottom - 14 ? 7 : 0;
                                    if (speed) {
                                        d.list.scrollTop += speed;
                                        highlight();
                                    }
                                }, 40);
                            }
                            d.x = e.clientX;
                            d.y = e.clientY;
                            highlight();
                        }}
                        onPointerCancel={clearDrag}
                        onLostPointerCapture={clearDrag}
                        onPointerUp={e => {
                            const d = drag.current;
                            if (!d || d.pointer !== e.pointerId) return;
                            d.x = e.clientX;
                            d.y = e.clientY;
                            const target = destination();
                            const anchor = queue.items[target];
                            clearDrag();
                            if (suppressClick.current && item && anchor?.entry && target !== i)
                                void edit(item, anchor, target > i);
                        }}
                        onAuxClick={e => item && middleClick(e, item)} onContextMenu={e => item && openActions(e, item)}
                        onClick={e => {
                            if (!item || drag.current || (e.detail && suppressClick.current)) return;
                            if (item.entry) void edit(item);
                            else showToast({ text: "Direct jump unavailable. Refresh the queue with Spotify desktop open." });
                        }}>
                        <span className={cl("browser-row-sub")}>{i + 1}</span>
                        <span className={cl("browser-row-title")}>{item?.name ?? "Unavailable"}</span>
                        <span className={cl("browser-row-sub")}>{item?.artists?.map(a => a.name).join(", ")}</span>
                    </button>
                ))}
            </div>
        </>
    );
}

interface Selected {
    item: Playlist;
    kind: "playlist" | "album";
}

function TrackList({ selected, onBack, onPlay }: {
    selected: Selected;
    onBack(): void;
    onPlay(contextUri: string, trackUri?: string): void;
}) {
    const { item, kind } = selected;
    const [tracks, setTracks] = useState<PlaylistTrack[] | null>(null);
    const [nextOffset, setNextOffset] = useState<number | null>(null);
    const [error, setError] = useState("");

    const loading = useRef(false);
    const alive = useRef(true);
    const load = (offset: number) => {
        if (loading.current) return;
        loading.current = true;
        setError("");
        (kind === "album" ? SpotifyStore.fetchAlbumTracks(item.id, offset) : SpotifyStore.fetchPlaylistTracks(item.id, offset))
            .then((r: TrackPage) => {
                if (!alive.current) return;
                setTracks(prev => [...(prev ?? []), ...r.tracks]);
                setNextOffset(r.hasMore ? r.nextOffset : null);
            })
            .catch(e => { if (alive.current) setError(e?.status === 403 ? "Spotify denied access to this playlist." : e?.status === 429 ? "Spotify rate limit. Try later." : "Couldn't load songs"); })
            .finally(() => { loading.current = false; });
    };

    useEffect(() => {
        alive.current = true;
        load(0);
        return () => { alive.current = false; };
    }, [item.id]);

    return (
        <>
            <div className={cl("browser-header")}>
                <button className={cl("button")} aria-label="Back" onClick={onBack}>
                    <Icon d={BACK_PATH} className={cl("button-icon")} />
                </button>
                <span className={cl("browser-title")} title={item.name}>{item.name}</span>
                <button className={cl("button")} aria-label={kind === "album" ? "Play album" : "Play playlist"} onClick={() => onPlay(item.uri)}>
                    <Icon d={PLAY_PATH} className={cl("button-icon")} />
                </button>
            </div>
            <div className={cl("browser-list")}>
                {error && <div className={cl("browser-note")}>{error}</div>}
                {!error && tracks?.length === 0 && nextOffset === null && <div className={cl("browser-note")}>No playable songs</div>}
                {!error && !tracks && <div className={cl("browser-note")}>Loading…</div>}
                {tracks?.map((t, i) => (
                    <button
                        key={t.uri + i}
                        className={cl("browser-row")}
                        onAuxClick={e => middleClick(e, t)} onContextMenu={e => openActions(e, kind === "album" ? { ...t, album: item } : t)} onClick={() => onPlay(item.uri, t.uri)}
                    >
                        <span className={cl("browser-row-title")}>{t.name}</span>
                        <span className={cl("browser-row-sub")}>{t.artists?.map(a => a.name).join(", ")}</span>
                    </button>
                ))}
                {nextOffset !== null && (
                    <button className={cl("browser-row")} onClick={() => load(nextOffset)}>
                        <span className={cl("browser-row-title")}>Load more</span>
                    </button>
                )}
            </div>
        </>
    );
}

function Art({ images }: { images?: { url: string; }[] | null; }) {
    const url = images?.[images.length - 1]?.url;
    return url
        ? <img className={cl("browser-art")} src={url} alt="" />
        : <span className={cl("browser-art")} />;
}

// Keep action and privacy identifiers, without retaining artwork and the raw API response.
function compactTrack({ uri, name, artists, album }: PlaylistTrack): PlaylistTrack {
    return {
        uri, name,
        artists: artists?.map(a => ({ name: a.name, id: a.id, uri: a.uri })),
        album: album && { name: album.name, uri: album.uri }
    };
}

const playlistCache = new Map<string, { version: string; tracks: PlaylistTrack[]; }>();
function cachePlaylist(key: string, version: string, tracks: PlaylistTrack[]) {
    playlistCache.delete(key);
    if (tracks.length > 25000) return;
    let total = tracks.length;
    for (const value of playlistCache.values()) total += value.tracks.length;
    for (const [old, value] of playlistCache) {
        if (total <= 25000 && playlistCache.size < 300) break;
        total -= value.tracks.length;
        playlistCache.delete(old);
    }
    playlistCache.set(key, { version, tracks });
}

export function clearPlaylistCache() {
    playlistCache.clear();
}

function PlaylistMatches({ playlists, query, play }: {
    playlists: Playlist[];
    query: string;
    play(context: string, uri: string): void;
}) {
    const [groups, setGroups] = useState<{ playlist: Playlist; tracks: PlaylistTrack[]; }[]>([]);
    const [failed, setFailed] = useState(0);
    const [limited, setLimited] = useState("");
    const [limit, setLimit] = useState(50);
    useEffect(() => setLimit(50), [query]);

    useEffect(() => {
        let cancelled = false;
        const account = SpotifyStore.playlistAccount();
        setGroups([]);
        setFailed(0);
        setLimited("");
        async function load() {
            for (const playlist of playlists) {
                if (cancelled) return;
                if (account !== SpotifyStore.playlistAccount()) return;
                const cacheKey = account + ":" + playlist.id;
                const cached = playlistCache.get(cacheKey);
                if (cached && cached.version === playlist.snapshot_id) {
                    playlistCache.delete(cacheKey);
                    playlistCache.set(cacheKey, cached);
                    setGroups(prev => [...prev, { playlist, tracks: cached.tracks }]);
                    continue;
                }
                try {
                    const tracks: PlaylistTrack[] = [];
                    let offset = 0;
                    while (!cancelled) {
                        if (account !== SpotifyStore.playlistAccount()) return;
                        const page = await SpotifyStore.fetchPlaylistTracks(playlist.id, offset);
                        if (cancelled || account !== SpotifyStore.playlistAccount()) return;
                        tracks.push(...page.tracks.map(compactTrack));
                        if (!page.hasMore || page.nextOffset <= offset) break;
                        offset = page.nextOffset;
                        await sleep(200);
                    }
                    if (cancelled) return;
                    if (playlist.snapshot_id) cachePlaylist(cacheKey, playlist.snapshot_id, tracks);
                    setGroups(prev => [...prev, { playlist, tracks }]);
                } catch (e: any) {
                    if (cancelled) return;
                    if (e?.status === 429) {
                        setLimited("Try again in " + Math.max(1, Math.ceil(((e.retryAt ?? Date.now() + 30000) - Date.now()) / 1000)) + "s.");
                        return;
                    }
                    setFailed(n => n + 1);
                }
                await sleep(200);
            }
        }
        const timer = setTimeout(load, 250);
        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [playlists]);

    const words = query.trim().toLowerCase().split(/\s+/);
    const matches = groups.flatMap(({ playlist, tracks }) => {
        const seen = new Set<string>();
        return tracks.filter(t => {
            if (seen.has(t.uri)) return false;
            seen.add(t.uri);
            const text = [t.name, ...t.artists?.map(a => a.name) ?? []].join(" ").toLowerCase();
            return words.every(word => text.includes(word));
        }).map(track => ({ playlist, track }));
    });
    const checked = groups.length + failed;
    return (
        <>
            <div className={cl("browser-section")}>
                {limited ? "Spotify rate limit. " + limited
                    : checked < playlists.length ? `Searching playlists · ${checked}/${playlists.length}`
                        : matches.length ? "Songs in your playlists" : "No matching songs"}
            </div>
            {failed > 0 && <div className={cl("browser-note")}>Couldn't read {failed} of your playlists.</div>}
            {matches.slice(0, limit).map(({ playlist, track }) => (
                <button key={playlist.id + track.uri} className={cl("browser-row")} onAuxClick={e => middleClick(e, track)} onContextMenu={e => openActions(e, track)}
                    title={track.name + " · " + playlist.name} onClick={() => play(playlist.uri, track.uri)}>
                    <Art images={playlist.images} />
                    <span className={cl("match")}>
                        <span className={cl("browser-row-title")}>{track.name}</span>
                        <span className={cl("browser-row-title")}>{track.artists?.map(a => a.name).join(", ")}</span>
                        <span className={cl("browser-row-title")}>{playlist.name}</span>
                    </span>
                </button>
            ))}
            {matches.length > limit && <button className={cl("browser-row")} onClick={() => setLimit(limit + 50)}>Show more</button>}
        </>
    );
}

function AddSong({ uri, title, back }: { uri: string; title: string; back(): void; }) {
    const [account] = useState(() => SpotifyStore.playlistAccount());
    const [connected, setConnected] = useState(false);
    const [message, setMessage] = useState("");
    const [busy, setBusy] = useState(true);
    const [lists, setLists] = useState<Playlist[]>([]);
    const [added, setAdded] = useState("");

    async function run(action: "status" | "connect" | "disconnect" | "add", playlist?: Playlist) {
        setBusy(true);
        setMessage(action === "connect" ? "Finish signing in through your browser…" : "Working…");
        try {
            const native = VencordNative.pluginHelpers.SpotifyControlsPlus as PluginNative<typeof import("./native")>;
            if (!native?.playlistAction) return setMessage("Restart Discord desktop to enable playlist editing.");
            if (account !== SpotifyStore.playlistAccount()) return setMessage("Account changed. Reopen the menu.");
            const result = await native.playlistAction(account, action, playlist?.id, uri);
            if (account !== SpotifyStore.playlistAccount()) return setMessage("Account changed. Reopen the menu.");
            if (result.connected !== undefined) setConnected(result.connected);
            if (result.error) return setMessage(result.error);
            if (playlist) {
                playlistCache.delete(account + ":" + playlist.id);
                playlistChanged();
                setAdded(playlist.id);
                return setMessage("Added to " + playlist.name);
            }
            if (result.connected) {
                const all = await SpotifyStore.fetchPlaylists(controller.current?.signal);
                const editable = all.filter(p => p.owner?.id === account || p.collaborative);
                setLists(editable.length ? editable : all);
                if (!all.length) return setMessage("No playlists found.");
            }
            setMessage("");
        } catch {
            setMessage("Couldn't load Spotify. Try reopening this menu.");
        } finally {
            setBusy(false);
        }
    }
    const controller = useRef<AbortController | null>(null);
    useEffect(() => {
        controller.current = new AbortController();
        void run("status");
        return () => controller.current?.abort();
    }, []);
    return <>
        <div className={cl("browser-header")}>
            <button className={cl("button")} aria-label="Back" onClick={back}><Icon d={BACK_PATH} /></button>
            <span className={cl("browser-title")}>Add to playlist</span>
        </div>
        <div className={cl("browser-section")}>{title}</div>
        {message && <div role="status" className={cl("browser-note")}>{message}</div>}
        {connected ? <>
            <div className={cl("browser-list")}>
                {lists.map(p => <button key={p.id} className={cl("browser-row")} disabled={busy || added === p.id}
                    onClick={() => run("add", p)}>
                    <Art images={p.images} />
                    <span className={cl("browser-row-title")}>{p.name}</span>
                    {added === p.id && "✓"}
                </button>)}
            </div>
            <button className={cl("browser-row")} disabled={busy} onClick={() => run("disconnect")}>Disconnect playlist access</button>
        </> : !busy && <>
            <div className={cl("browser-note")}>Sign in with the Spotify account linked to Discord to edit playlists.</div>
            <button className={cl("browser-row")} onClick={() => run("connect")}>Connect Spotify</button>
        </>}
    </>;
}

﻿export function openActions(e: React.MouseEvent, song: PlaylistTrack | null) {
    e.preventDefault();
    e.stopPropagation();
    window.dispatchEvent(new CustomEvent("vc-song-actions", { detail: song }));
}

function Actions({ song, back }: { song: PlaylistTrack | null; back(): void; }) {
    const [page, setPage] = useState(song ? "main" : "manager");
    const [busy, setBusy] = useState(false);
    const [query, setQuery] = useState("");
    const { privateItems, automaticPrivacy, showUnfiltered } = settings.use(["privateItems", "automaticPrivacy", "showUnfiltered"]);
    const link = "https://open.spotify.com/track/" + song?.uri.split(":").pop();
    function rule(key: string, name: string) {
        const next = { ...privateItems };
        if (next[key]) delete next[key];
        else next[key] = name;
        settings.store.privateItems = next;
    }
    async function changeQueue(kind: "next" | "remove") {
        if (!song || busy) return;
        setBusy(true);
        try {
            await SpotifyStore.editQueue(kind, song);
            if (kind === "next") showToast({ text: "Queued next: " + song.name, variant: "success" });
            await sleep(250);
            back();
        } catch {
            showToast({ text: "Queue change unconfirmed. Check Spotify and refresh the queue." });
        } finally {
            setBusy(false);
        }
    }
    function share() {
        const input = document.querySelector<HTMLElement>('main [data-slate-editor="true"][contenteditable="true"][role="textbox"]');
        if (input && input.getClientRects().length) {
            input.focus();
            insertTextIntoChatInputBox(" " + link + " ");
        } else copyWithToast(link, "No chat input found. Copied link.");
        back();
    }
    const entries = Object.entries(privateItems).filter(([, name]) => name.toLowerCase().includes(query.toLowerCase()));
    if (song && page === "playlist") return <AddSong uri={song.uri} title={song.name} back={() => setPage("main")} />;
    return <>
        <div className={cl("browser-header")}>
            <button className={cl("button")} aria-label="Back" onClick={() => song && page !== "main" ? setPage(page === "manager" ? "privacy" : "main") : back()}>
                <Icon d={BACK_PATH} />
            </button>
            <span className={cl("browser-title")}>{page === "manager" ? "Privacy manager" : song?.name}</span>
        </div>
        <div className={cl("browser-list")}>
            {page === "main" && song && <>
                {IS_DISCORD_DESKTOP && song.uri.startsWith("spotify:track:") &&
                    <button className={cl("browser-row")} disabled={busy} onClick={() => changeQueue("next")}>{busy ? "Updating…" : "Add to queue"}</button>}
                {song.entry && <button className={cl("browser-row")} disabled={busy} onClick={() => changeQueue("remove")}>Remove from queue</button>}
                <button className={cl("browser-row")} onClick={() => setPage("playlist")}>Add to playlist ›</button>
                <button className={cl("browser-row")} onClick={share}>Share to channel</button>
                <button className={cl("browser-row")} onClick={() => setPage("privacy")}>Privacy settings ›</button>
                <button className={cl("browser-row")} onClick={() => copyWithToast(link)}>Copy song link</button>
                <button className={cl("browser-row")} onClick={() => copyWithToast(song.name)}>Copy song name</button>
            </>}
            {page === "privacy" && song && <>
                <div className={cl("browser-section")}>Automatically hide</div>
                {options(song).map(i => <button key={i.key} className={cl("browser-row")} role="checkbox"
                    aria-checked={!!privateItems[i.key]} onClick={() => rule(i.key, i.name)}>
                    {privateItems[i.key] ? "☑" : "☐"} <span className={cl("browser-row-title")}>{i.type} · {i.name}</span>
                </button>)}
                <button className={cl("browser-row")} onClick={() => setPage("manager")}>Manage rules ›</button>
            </>}
            {page === "manager" && <>
                <button className={cl("browser-row")} role="switch" aria-checked={showUnfiltered}
                    onClick={() => settings.store.showUnfiltered = !showUnfiltered}>
                    Show unfiltered songs · {showUnfiltered ? "On" : "Off"}
                </button>
                <button className={cl("browser-row")} role="switch" aria-checked={automaticPrivacy}
                    onClick={() => settings.store.automaticPrivacy = !automaticPrivacy}>
                    Automatic privacy · {automaticPrivacy ? "On" : "Off"}
                </button>
                <input className={cl("browser-input")} placeholder="Search rules" value={query} onChange={e => setQuery(e.currentTarget.value)} />
                {!entries.length && <div className={cl("browser-note")}>No matching rules. Right-click a song to add one.</div>}
                {entries.map(([key, name]) => <button key={key} className={cl("browser-row")} title={"Remove rule for " + name}
                    onClick={() => rule(key, name)}>
                    <span className={cl("browser-row-title")}>{key.split(":")[1]} · {name}</span> ×
                </button>)}
            </>}
        </div>
    </>;
}

const lastMenu = new Map<string, { selected: Selected | null; query: string; }>();

function Panel({ anchor, mode, onClose, initial }: { initial: PlaylistTrack | null; anchor: HTMLElement | null; mode: Mode; onClose(): void; }) {
    const [song, setSong] = useState<PlaylistTrack | null | undefined>(mode === "actions" ? initial : undefined);
    const [refresh, bump] = useState(0);
    useEffect(() => {
        const handle = (e: Event) => setSong((e as CustomEvent).detail);
        window.addEventListener("vc-song-selected", handle);
        return () => window.removeEventListener("vc-song-selected", handle);
    }, []);
    const panelRef = useRef<HTMLDivElement>(null);
    const [playlists, setPlaylists] = useState<Playlist[] | null>(null);
    const activeAccount = useStateFromStores([SpotifyStore], () => SpotifyStore.playlistAccount());
    const [originalAccount] = useState(activeAccount);
    useEffect(() => { if (activeAccount !== originalAccount) onClose(); }, [activeAccount]);
    const o = useOptions();
    const theme = useTheme(o, SpotifyStore.track?.album?.image?.url);
    const key = originalAccount + ":" + mode;
    const remember = o.rememberMenu && !!originalAccount && (mode === "playlists" || mode === "search");
    const [selected, setSelected] = useState<Selected | null>(() => remember ? lastMenu.get(key)?.selected ?? null : null);
    const [query, setQuery] = useState(() => remember ? lastMenu.get(key)?.query ?? "" : "");
    useEffect(() => {
        if (remember) lastMenu.set(key, { selected, query });
        else lastMenu.delete(key);
    }, [remember, selected, query, key]);
    const [results, setResults] = useState<{ tracks: PlaylistTrack[]; albums: Album[]; } | null>(null);
    const [error, setError] = useState<string | null>(null);

    // Fixed position above the player, so the panel can't be clipped by the sidebar
    const [style] = useState<React.CSSProperties>(() => {
        const rect = (anchor?.closest("#vc-spotify-plus-player") ?? anchor)?.getBoundingClientRect();
        if (!rect) return {};
        return { left: rect.left, width: rect.width, bottom: window.innerHeight - rect.top + 8 };
    });

    useEffect(() => {
        const onDown = (e: MouseEvent) => {
            const target = e.target as Node;
            if (!(target as Element).closest?.(".vc-spotify-plus-device-button") && !panelRef.current?.contains(target) && !anchor?.contains(target)) onClose();
        };
        const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };

        document.addEventListener("mousedown", onDown);
        document.addEventListener("keydown", onKey);
        return () => {
            document.removeEventListener("mousedown", onDown);
            document.removeEventListener("keydown", onKey);
        };
    }, []);

    useEffect(() => {
        if (mode === "queue" || mode === "actions" || mode === "devices" || (mode === "search" && query.trim())) return;
        if (playlists) return;
        const controller = new AbortController();
        SpotifyStore.fetchPlaylists(controller.signal)
            .then(items => { if (!controller.signal.aborted) setPlaylists(items); })
            .catch(e => {
                if (!controller.signal.aborted) setError(e?.status === 429 ? "Spotify rate limit. Try later." : "Couldn't load playlists");
            });
        return () => controller.abort();
    }, [mode === "search" && !!query.trim()]);

    // Debounced search; `cancelled` drops responses that arrive after the query changed
    useEffect(() => {
        const q = query.trim();
        setResults(null);
        if (!q || mode !== "search") return;

        let cancelled = false;
        const timeout = setTimeout(() => {
            SpotifyStore.search(q)
                .then(r => { if (!cancelled) setResults(r); })
                .catch(() => { if (!cancelled) setError("Search failed"); });
        }, 300);

        return () => {
            cancelled = true;
            clearTimeout(timeout);
        };
    }, [query]);

    const play = (contextUri: string, trackUri?: string) => {
        setError(null);
        SpotifyStore.playContext(contextUri, trackUri)
            .then(onClose)
            .catch(e => setError(e?.status === 404 ? NO_DEVICE
                : e?.message === "Speaker bridge unavailable" ? "Open Spotify desktop or check Plus settings → Connection." : "Couldn't start playback"));
    };

    const searching = query.trim().length > 0;
    const label = mode === "playlists" ? "Search songs in your playlists" : "Search songs and albums";

    return (
        <div ref={panelRef} className={cl("browser")} style={{
                ...style, ...theme, "--scp-rows": o.queueRows,
                ...(o.width ? { width: Math.min(innerWidth - 16, Math.max(225, o.width)), left: Math.max(8, Math.min(Number(style.left) || 8, innerWidth - Math.max(225, o.width) - 8)) } : {}),
                ...(o.height ? { maxHeight: Math.min(Math.max(160, o.height), innerHeight - Number(style.bottom ?? 0) - 8) } : {})
            } as React.CSSProperties}>
            {song !== undefined ? <Actions key={song?.uri} song={song} back={() => {
                if (mode === "actions") onClose();
                else {
                    setSong(undefined);
                    bump(n => n + 1);
                }
            }} /> : <>
            {error && <div className={cl("browser-note", "browser-error")}>{error}</div>}
            {mode === "devices" ? <Devices close={onClose} /> : mode === "queue" ? <UpNext key={refresh} /> : selected ? (
                <TrackList selected={selected} onBack={() => setSelected(null)} onPlay={play} />
            ) : (
                <>
                    <div className={cl("browser-search")}>
                        <input
                            className={cl("browser-input")}
                            type="text"
                            placeholder={label}
                            aria-label={label}
                            autoFocus={mode === "search"}
                            value={query}
                            onChange={e => { setError(null); setQuery(e.currentTarget.value); }}
                        />
                    </div>
                    <div className={cl("browser-list")} key={String(searching)}>
                        {searching && mode === "playlists" ? (
                            playlists ? <PlaylistMatches playlists={playlists} query={query} play={play} />
                                : !error && <div className={cl("browser-note")}>Loading playlists…</div>
                        ) : searching ? (
                            <>
                                {!results && !error && <div className={cl("browser-note")}>Searching…</div>}
                                {results && !results.tracks.length && !results.albums.length &&
                                    <div className={cl("browser-note")}>No results</div>}
                                {!!results?.tracks.length && <div className={cl("browser-section")}>Songs</div>}
                                {results?.tracks.map(t => (
                                    <button
                                        key={t.uri}
                                        className={cl("browser-row")}
                                        onAuxClick={e => middleClick(e, t)} onContextMenu={e => openActions(e, t)} onClick={() => t.album ? play(t.album.uri, t.uri) : play(t.uri)}
                                    >
                                        <span className={cl("browser-row-title")}>{t.name}</span>
                                        <span className={cl("browser-row-sub")}>{t.artists?.map(a => a.name).join(", ")}</span>
                                    </button>
                                ))}
                                {!!results?.albums.length && <div className={cl("browser-section")}>Albums</div>}
                                {results?.albums.map(a => (
                                    <button key={a.id} className={cl("browser-row")} onClick={() => setSelected({ item: a, kind: "album" })}>
                                        <Art images={a.images} />
                                        <span className={cl("browser-row-title")}>{a.name}</span>
                                        <span className={cl("browser-row-sub")}>{a.artists?.map(x => x.name).join(", ")}</span>
                                    </button>
                                ))}
                            </>
                        ) : (
                            <>
                                {!playlists && !error && <div className={cl("browser-note")}>Loading…</div>}
                                {playlists?.map(p => (
                                    <button key={p.id} className={cl("browser-row")} onClick={() => setSelected({ item: p, kind: "playlist" })}>
                                        <Art images={p.images} />
                                        <span className={cl("browser-row-title")}>{p.name}</span>
                                    </button>
                                ))}
                            </>
                        )}
                    </div>
                </>
            )}
            </>}
        </div>
    );
}

export function BrowserButtons({ className }: { className?: string; }) {
    const o = useOptions();
    const [mode, setMode] = useState<Mode | null>(null);
    useEffect(() => {
        const devices = () => {
            clearTimeout(timer.current);
            setPreview(false);
            setMode(m => m === "devices" ? null : "devices");
        };
        window.addEventListener("vc-spotify-plus-devices", devices);
        return () => window.removeEventListener("vc-spotify-plus-devices", devices);
    }, []);
    const [initial, setInitial] = useState<PlaylistTrack | null>(null);
    useEffect(() => {
        const handle = (e: Event) => {
            const song = (e as CustomEvent).detail;
            clearTimeout(timer.current);
            setPreview(false);
            setInitial(song);
            if (mode) window.dispatchEvent(new CustomEvent("vc-song-selected", { detail: song }));
            else setMode("actions");
        };
        window.addEventListener("vc-song-actions", handle);
        return () => window.removeEventListener("vc-song-actions", handle);
    }, [mode]);

    const wrapRef = useRef<HTMLDivElement>(null);

    const [preview, setPreview] = useState(false);
    const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    useEffect(() => () => clearTimeout(timer.current), []);
    const toggle = (m: Mode) => {
        clearTimeout(timer.current);
        setPreview(false);
        setMode(cur => cur === m && !preview ? null : m);
    };

    return (
        <div ref={wrapRef} className={className} onContextMenuCapture={() => {
            clearTimeout(timer.current);
            setPreview(false);
        }}
            onMouseEnter={() => clearTimeout(timer.current)}
            onMouseLeave={() => {
                clearTimeout(timer.current);
                if (preview) timer.current = setTimeout(() => setMode(null), o.closeDelay);
            }}>
            <Ordered row={0}>
            <button className={cl("button")} aria-label="Up next" aria-expanded={mode === "queue"}
                onMouseEnter={() => {
                    if (!mode) {
                        const open = () => { setPreview(true); setMode("queue"); };
                        if (o.queueHover) timer.current = setTimeout(open, o.queueHover);
                        else open();
                    }
                }}
                onMouseLeave={() => { if (!preview) clearTimeout(timer.current); }}
                onClick={() => { clearTimeout(timer.current); toggle("queue"); }}>
                <Icon d="M3 5h18v2H3zm0 6h10v2H3zm0 6h10v2H3zm13-7v10l7-5z" className={cl("button-icon")} />
            </button>
            <Tooltip text="Browse playlists">
                {tooltipProps => (
                    <button
                        {...tooltipProps}
                        className={cl("button")}
                        aria-label="Browse playlists"
                        aria-expanded={mode === "playlists"}
                        onClick={() => toggle("playlists")}
                    >
                        <Icon d={LIST_PATH} className={cl("button-icon")} />
                    </button>
                )}
            </Tooltip>
            <Tooltip text="Search songs and albums">
                {tooltipProps => (
                    <button
                        {...tooltipProps}
                        className={cl("button")}
                        aria-label="Search songs and albums"
                        aria-expanded={mode === "search"}
                        onClick={() => toggle("search")}
                    >
                        <Icon d={SEARCH_PATH} className={cl("button-icon")} />
                    </button>
                )}
            </Tooltip>
            </Ordered>
            <button type="button" className={classes(cl("button"), "scp-settings-button")}
                title="Customize SpotifyControlsPlus" aria-label="Customize SpotifyControlsPlus"
                onClick={() => {
                    clearTimeout(timer.current);
                    setPreview(false);
                    setMode(null);
                    openPluginModal(plugins.SpotifyControlsPlus);
                }}>
                <MainSettingsIcon width={16} height={16} />
            </button>
            {mode && ReactDOM.createPortal(
                <Panel initial={initial} key={mode} anchor={wrapRef.current} mode={mode} onClose={() => setMode(null)} />,
                document.body
            )}
        </div>
    );
}

export function IdlePlayer() {
    const o = useOptions();
    const theme = useTheme(o);
    const [error, setError] = useState(false);

    return (
        <div id="vc-spotify-plus-player" className={cl("idle")} style={theme}>
            <span className={cl("idle-label")}>{error ? "No Spotify device found" : "Nothing playing"}</span>
            <div className={cl("idle-buttons")}>
                {!o.hidden.includes("Play") && <Tooltip text="Play">
                    {tooltipProps => (
                        <button
                            {...tooltipProps}
                            className={cl("button")}
                            aria-label="Play"
                            onClick={() => {
                                setError(false);
                                SpotifyStore.resume().catch(() => setError(true));
                            }}
                        >
                            <Icon d={PLAY_PATH} className={cl("button-icon")} />
                        </button>
                    )}
                </Tooltip>}
                {!o.hidden.includes("Devices") && <button className={cl("button")} aria-label="Connect to a device" title="Connect to a device"
                    onClick={() => window.dispatchEvent(new Event("vc-spotify-plus-devices"))}>
                    <Icon d="M4 9v6h4l5 4V5L8 9zm12 0v6a4 4 0 0 0 0-6zm2-4v2a6 6 0 0 1 0 10v2a8 8 0 0 0 0-14z" />
                </button>}
                <BrowserButtons className={cl("idle-buttons")} />
            </div>
        </div>
    );
}
