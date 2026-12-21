/*
 * Vencord, a modification for Discord's desktop app
 * Copyright (c) 2022 Vendicated and contributors
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
*/

import { isPluginEnabled } from "@api/PluginManager";
import OpenInAppPlugin from "@plugins/openInApp";
import type { PluginNative } from "@utils/types";
import { findByProps, findByPropsLazy, proxyLazyWebpack } from "@webpack";
import { Flux, FluxDispatcher, showToast } from "@webpack/common";

import { settings } from ".";
import type { ConnectDevice } from "./Devices";
import { accounts } from "./Privacy";
import { request } from "./SpotifyRequests";

export interface Track {
    id: string;
    name: string;
    duration: number;
    isLocal: boolean;
    album: {
        id: string;
        name: string;
        image: {
            height: number;
            width: number;
            url: string;
        };
    };
    artists: {
        id: string;
        href: string;
        name: string;
        type: string;
        uri: string;
    }[];
}

interface PlayerState {
    vcSpeakerSync?: boolean;
    accountId: string;
    track: Track | null;
    volumePercent: number,
    isPlaying: boolean,
    repeat: boolean,
    position: number,
    context?: any;
    device?: Device;

    // added by patch
    actual_repeat: Repeat;
    shuffle: boolean;
}

interface Device {
    id: string | null;
    is_active: boolean;
    is_restricted?: boolean;
    is_private_session?: boolean;
    name?: string;
}

type Repeat = "off" | "track" | "context";

export interface Playlist {
    owner?: { id: string; };
    collaborative?: boolean;
    snapshot_id?: string;
    id: string;
    name: string;
    uri: string;
    images?: { url: string; }[] | null;
}

export interface PlaylistTrack {
    entry?: { account: string; uid: string; version: string; };
    uri: string;
    name: string;
    artists?: { name: string; id?: string; uri?: string; }[];
    album?: { uri: string; name: string; };
}

export interface Album extends Playlist {
    artists?: { name: string; }[];
}

export interface TrackPage {
    tracks: PlaylistTrack[];
    nextOffset: number;
    hasMore: boolean;
}

// Don't wanna run before Flux and Dispatcher are ready!
export const SpotifyStore = proxyLazyWebpack(() => {
    // For some reason ts hates extends Flux.Store
    const { Store } = Flux;

    const SpotifySocket = findByProps("getActiveSocketAndDevice");
    const SpotifyAPI = findByPropsLazy("vcSpotifyMarker");

    function playbackError(e: any) {
        if (e?.speaker) return showToast({ text: e.speaker });
        showToast({ text: e?.status === 429 ? "Spotify rate limit. Try again later."
            : e?.status === 401 ? "Spotify authorization expired. Check Discord Connections."
                : e?.status === 403 ? "Spotify denied control on this device."
                : e?.status === 404 ? "Spotify couldn’t find an active player." : "Spotify playback control unavailable." });
    }

    const API_BASE = "https://api.spotify.com/v1/me/player";

    class SpotifyStore extends Store {
        public mPosition = 0;
        public _start = 0;

        public track: Track | null = null;
        public device: Device | null = null;
        public isPlaying = false;
        public repeat: Repeat = "off";
        public shuffle = false;
        public volume = 0;

        public isSettingPosition = false;

        public openExternal(path: string) {
            const url = settings.store.useSpotifyUris || isPluginEnabled(OpenInAppPlugin.name)
                ? "spotify:" + path.replaceAll("/", (_, idx) => idx === 0 ? "" : ":")
                : "https://open.spotify.com" + path;

            VencordNative.native.openExternal(url);
        }

        // Need to keep track of this manually
        public get position(): number {
            let pos = this.mPosition;
            if (this.isPlaying) {
                pos += Date.now() - this._start;
            }
            return pos;
        }

        public set position(p: number) {
            this.mPosition = p;
            this._start = Date.now();
        }

        reportError = playbackError;

        prev() {
            this._req("post", "/previous").catch(playbackError);
        }

        next() {
            return this._req("post", "/next");
        }

        async liveQueue() {
            const account = this.playlistAccount();
            const result = await this.desktopInfo("", { kind: "read" }).catch(() => null);
            if (account !== this.playlistAccount()) throw Error("Spotify account changed");
            if (!result?.queue || !account) return this.fetchQueue();
            const { current, version, items } = result.queue;
            return {
                current,
                items: items.map(({ uid, ...song }): PlaylistTrack => ({
                    ...song, entry: uid ? { account, uid, version } : undefined
                }))
            };
        }

        async editQueue(kind: "next" | "jump" | "remove" | "move", song: PlaylistTrack, anchor?: PlaylistTrack, after = false) {
            const { entry, uri } = song;
            if (kind !== "next" && (!entry || entry.account !== this.playlistAccount())) throw Error();
            if (kind === "move" && (!anchor?.entry || anchor.entry.version !== entry?.version)) throw Error();
            const result = await this.desktopInfo("", { kind, uri, uid: entry?.uid, version: entry?.version, anchor: anchor?.entry?.uid, after });
            if (!result?.accepted) throw Error();
            if (kind === "jump") this.refreshSoon?.();
        }

        async fetchQueue() {
            const { body } = await this._call("get", API_BASE + "/queue");
            if (!Array.isArray(body?.queue)) throw new Error("Queue unavailable");
            return {
                current: body.currently_playing?.uri as string | undefined,
                items: body.queue as (PlaylistTrack | null)[]
            };
        }

        setVolume(percent: number) {
            const revision = ++this.volumeRevision;
            const account = this.playlistAccount();
            const { id, name } = this.device ?? {};
            return this._req("put", "/volume", {
                query: {
                    volume_percent: Math.round(percent)
                }

            }).then(() => {
                if (revision !== this.volumeRevision || account !== this.playlistAccount()
                    || id !== this.device?.id || name !== this.device?.name) return;
                this.volume = percent;
                this.emitChange();
            }).catch(e => {
                if (revision === this.volumeRevision) throw e;
            });
        }

        setPlaying(playing: boolean) {
            this._req("put", playing ? "/play" : "/pause").catch(playbackError);
        }

        setRepeat(state: Repeat) {
            this._req("put", "/repeat", {
                query: { state }
            }).catch(playbackError);
        }

        private shuffleRevision = 0;

        setShuffle(state: boolean) {
            const revision = ++this.shuffleRevision;
            const account = this.playlistAccount();
            this._req("put", "/shuffle", {
                query: { state }
            }).then(() => {
                if (revision !== this.shuffleRevision || account !== this.playlistAccount()) return;
                this.shuffle = state;
                this.emitChange();
            }).catch(playbackError);
        }

        seek(ms: number) {
            if (this.isSettingPosition) return Promise.resolve();

            this.isSettingPosition = true;
            const trackId = this.track?.id;

            return this._req("put", "/seek", {
                query: {
                    position_ms: Math.round(ms)
                }
            }).then(() => {
                if (this.track?.id === trackId) this.position = ms;
            }).catch(playbackError).finally(() => {
                this.isSettingPosition = false;
                this.emitChange();
            });
        }

        linkedSocket() {
            const active = SpotifySocket?.getActiveSocketAndDevice?.()?.socket;
            if (active?.accountId) return active;
            const linked = accounts?.getAccounts?.()?.find(a => a.type === "spotify" && !a.revoked);
            if (!linked) return;
            const socket = SpotifySocket?.vcLinkedSpotifySocket?.(linked.id)
                ?? SpotifySocket?.getPlayableComputerDevices?.()?.find((d: any) => d.socket?.accountId === linked.id)?.socket;
            if (socket?.accountId === linked.id) return socket;
        }

        async desktopInfo(target = "", queueOp?: import("./native").QueueOp) {
            const account = this.playlistAccount();
            if (!account || !IS_DISCORD_DESKTOP || typeof VencordNative === "undefined") return;
            const native = VencordNative.pluginHelpers.SpotifyControlsPlus as PluginNative<typeof import("./native")>;
            const result = await native?.desktopConnect?.(account, target, queueOp);
            if (account === this.playlistAccount()) return result;
        }

        remembered = false;

        // Raw request with the connected account's token, for endpoints outside /me/player
        async _call(method: "get" | "put" | "post", url: string, data: any = {}) {
            const socket = this.linkedSocket();
            if (!socket || typeof SpotifyAPI?.[method] !== "function") {
                showToast({ text: "SpotifyControlsPlus disconnected. Check Spotify and Vencord compatibility." });
                throw new Error("Spotify connection or Discord integration unavailable");
            }
            const key = method === "get" ? JSON.stringify([url, data.query]) : null;
            return request(socket.accountId, key, () => SpotifyAPI[method](socket.accountId, socket.accessToken, { url, ...data }));
        }


        // Discord may only report the desktop even while Connect is playing on a speaker.
        revision = 0;
        confirmedUntil = 0;
        refreshSoon?: () => void;

        watchPlayback() {
            let stopped = false;
            let busy = false;
            let dirty = false;
            const started = Date.now();
            let signal = false;
            let nextAllowed = 0;
            let failures = 0;
            let connected = false;
            let retryListener: ReturnType<typeof setTimeout>;
            const interval = () => connected ? (this.isPlaying ? 15000 : 30000) : (this.isPlaying ? 5000 : 12000);
            let timer: ReturnType<typeof setTimeout>;
            const schedule = (delay: number) => {
                clearTimeout(timer);
                if (!stopped) timer = setTimeout(poll, Math.max(delay, nextAllowed - Date.now()));
            };
            const poll = async () => {
                busy = true;
                dirty = false;
                const triggered = signal;
                signal = false;
                nextAllowed = Date.now() + 650;
                let backoff = 0;
                try {
                    const account = this.playlistAccount();
                    if (!account || typeof SpotifyAPI?.get !== "function") return;
                    const revision = this.revision;
                    const response = await this._call("get", API_BASE);
                    failures = 0;
                    if (stopped || account !== this.playlistAccount() || revision !== this.revision) return;
                    const unsupported = response.body?.device?.is_active && ["ad", "episode"].includes(response.body.currently_playing_type);
                    if (response.status === 204 || unsupported || (response.body?.item && !response.body?.device?.is_active && !response.body.is_playing)) {
                        // An idle desktop remembers its last track even when Connect has no active player.
                        const info = unsupported ? null : await this.desktopInfo().catch(() => null);
                        if (stopped || account !== this.playlistAccount() || revision !== this.revision) return;
                        const id = /^spotify:track:([a-zA-Z0-9]{22})$/.exec(info?.track ?? "")?.[1];
                        if (id && info) {
                            const item = response.body?.item?.id === id ? response.body.item
                                : this.track?.id === id ? null
                                    : (await this._call("get", "https://api.spotify.com/v1/tracks/" + id).catch(() => null))?.body;
                            if (stopped || account !== this.playlistAccount() || revision !== this.revision) return;
                            if (this.track?.id === id || (item?.id === id && item.album && item.artists?.length)) {
                                this.applyPlayback({ item: item ?? { ...this.track, type: "track" }, is_playing: false,
                                    progress_ms: Number.isFinite(info.position) ? info.position : 0,
                                    device: { is_active: false } }, true);
                                return;
                            }
                        }
                        if (!this.confirmedUntil && !this.remembered && !this.device?.is_active) return;
                        this.remembered = false;
                        this.details = undefined;
                        this.confirmedUntil = 0;
                        this.isPlaying = false;
                        this.device = null;
                        if (this.speakerAccount) this.speakerUpdate++;
                        this.isSettingPosition = false;
                        this.emitChange();
                    } else {
                        this.applyPlayback(response.body);
                        if (connected && this.confirmedUntil > Date.now() && response.body?.device?.is_active && response.body?.item?.type === "track")
                            this.confirmedUntil = Date.now() + interval() + 2000;
                    }
                } catch (e: any) {
                    backoff = Math.max(Math.min(30000, 1000 * 2 ** Math.min(5, failures++)), (e?.retryAt ?? 0) - Date.now());
                    return;
                } finally {
                    busy = false;
                    if (backoff) nextAllowed = Date.now() + backoff;
                    // Spotify Connect sometimes reports the old track just after a change.
                    const startup = !this.isPlaying && Date.now() - started < 15000;
                    schedule(backoff || (signal ? 130 : dirty ? 700 : triggered ? 1400 : startup ? 2000 : interval()));
                }
            };
            this.refreshSoon = () => {
                this.revision++;
                if (busy) dirty = true;
                else schedule(signal ? 130 : 700);
            };
            const listen = async () => {
                if (!IS_DISCORD_DESKTOP || typeof VencordNative === "undefined") return;
                const native = VencordNative.pluginHelpers.SpotifyControlsPlus as PluginNative<typeof import("./native")>;
                let serial = -1;
                while (!stopped && native?.waitForPlayback) {
                    const event = await native.waitForPlayback(serial);
                    if (stopped) return;
                    if (!Number.isFinite(event?.serial)) throw new Error("Invalid bridge update");
                    const changed = connected !== event.connected;
                    connected = event.connected;
                    if (serial >= 0 && (event.serial !== serial || changed) && !signal) {
                        signal = true;
                        if (busy) this.revision++;
                        else schedule(130);
                    }
                    serial = event.serial;
                }
            };
            const subscribe = () => void listen().catch(() => {
                if (stopped) return;
                connected = false;
                if (!busy) schedule(700);
                retryListener = setTimeout(subscribe, 4000);
            });
            subscribe();
            schedule(0);
            return () => {
                stopped = true;
                clearTimeout(retryListener);
                clearTimeout(timer);
                this.refreshSoon = undefined;
                this.confirmedUntil = 0;
            };
        }

        speakerUpdate = 0;
        speakerAccount = "";

        // Discord builds its Spotify activity from Flux, independently of this panel.
        syncSpeakerActivity(allowed: (account: string, track: string) => boolean) {
            const accountId = this.speakerAccount;
            if (!accountId || accountId !== this.playlistAccount() || SpotifySocket.getSyncingWith?.()) return;
            const current = SpotifySocket.getPlayerState?.(accountId);
            const track = this.track;
            const playing = !!(track && this.isPlaying && !this.device?.is_private_session
                && allowed(accountId, track.id));
            const position = playing ? Math.round(this.position) : 0;
            if (!playing && !current) return;
            if (playing && current?.track?.id === track?.id && Math.abs(Date.now() - position - current.startTime) < 2000) return;

            FluxDispatcher.dispatch({
                type: "SPOTIFY_PLAYER_STATE", vcSpeakerSync: true, accountId,
                track: playing && track ? { ...track, type: "track", album: { ...track.album, type: "album" } } : null,
                volumePercent: this.volume, isPlaying: playing, position,
                repeat: this.repeat !== "off", actual_repeat: this.repeat, shuffle: this.shuffle,
                device: this.device ? { ...this.device } : undefined
            });
        }

        details?: { id: string; uri?: string; year?: string; explicit?: boolean; };

        applyPlayback(state: any, remembered = false) {
            const item = state?.item;
            if ((!remembered && !state?.device?.is_active) || item?.type !== "track" || !item.id || !item.album || !Array.isArray(item.artists) || !item.artists.length || item.artists.some((artist: unknown) => !artist)) return;
            const changed = this.track?.id !== item.id;
            if (remembered && changed) this.details = undefined;
            if (changed) this.track = {
                id: item.id, name: item.name, duration: item.duration_ms, isLocal: !!item.is_local,
                artists: item.artists,
                album: { id: item.album.id, name: item.album.name, image: item.album.images?.[0] ?? { url: "", width: 0, height: 0 } }
            };
            if (!remembered) this.details = { id: item.id, uri: state.context?.uri,
                year: item.album.release_date?.slice(0, 4), explicit: !!item.explicit };
            this.remembered = remembered;
            this.device = remembered ? null : state.device;
            if (!remembered) this.speakerAccount = state.device.is_restricted ? this.playlistAccount() : "";
            if (this.speakerAccount) this.speakerUpdate++;
            this.confirmedUntil = remembered ? 0 : Date.now() + (state.is_playing ? 7000 : 14000);
            const position = state.progress_ms ?? 0;
            if (changed || this.isPlaying !== state.is_playing || this.isSettingPosition || Math.abs(this.position - position) > 750)
                this.position = position;
            this.isPlaying = state.is_playing;
            this.isSettingPosition = false;
            this.volume = state.device.volume_percent ?? this.volume;
            this.repeat = state.repeat_state ?? this.repeat;
            this.shuffle = state.shuffle_state ?? this.shuffle;
            this.emitChange();
        }

        // Only wake an idle device if Spotify reports no active player.
        async _deviceId(): Promise<string | undefined> {
            if (this.device?.id && !this.device.is_active && !this.device.is_restricted && !this.remembered) return this.device.id;

            const devices = (await this.fetchDevices(false)).filter(d => d.id && !d.is_restricted);
            return (devices.find(d => d.is_active) ?? devices.find(d => d.type === "Computer") ?? (this.remembered ? undefined : devices[0]))?.id ?? undefined;
        }

        async fetchDevices(includeDesktop = true): Promise<ConnectDevice[]> {
            const account = this.playlistAccount();
            const [res, info] = await Promise.all([
                this._call("get", API_BASE + "/devices").catch(e => {
                    if (!includeDesktop || e?.status === 429) throw e;
                    return null;
                }),
                includeDesktop ? this.desktopInfo().catch(() => null) : null
            ]);
            if (account !== this.playlistAccount() || (!Array.isArray(res?.body?.devices) && !info?.devices.length))
                throw new Error("Device list unavailable");
            const list: ConnectDevice[] = Array.isArray(res?.body?.devices) ? res.body.devices.filter(Boolean) : [];
            for (const d of info?.devices ?? []) {
                const match = list.findIndex(w => !w.id?.startsWith("desktop:") &&
                    (w.id === d.id.slice(8) || (w.name === d.name && info?.devices.filter(v => v.name === d.name).length === 1)));
                if (match < 0) list.push(d);
                else if (!list[match].id || list[match].is_restricted) list[match] = d;
            }
            return list;
        }

        async transfer(id: string) {
            if (!id) throw new Error("Device unavailable");
            if (id.startsWith("desktop:")) {
                if (!await this.desktopInfo(id)) throw new Error("Desktop transfer unavailable");
                this.refreshSoon?.();
                return;
            }
            await this._call("put", API_BASE, { body: { device_ids: [id], play: this.isPlaying } });
            this.refreshSoon?.();
        }

        async playActive(body?: object) {
            return this._req("put", "/play", body ? { body } : {});
        }

        resume() {
            return this.playActive();
        }

        async playContext(contextUri: string, trackUri?: string) {
            const account = this.playlistAccount();
            if (!IS_DISCORD_DESKTOP || !this.device?.is_active || !this.device.is_restricted || this.confirmedUntil <= Date.now()) {
                try {
                    return await this.playActive({
                        context_uri: contextUri,
                        ...(trackUri && { offset: { uri: trackUri } })
                    });
                } catch (e: any) {
                    if (!IS_DISCORD_DESKTOP || e?.status !== 403 || e.body?.error?.message !== "Restricted device") throw e;
                }
            }
            if (!account || account !== this.playlistAccount()) throw new Error("Account changed");
            const native = VencordNative.pluginHelpers.SpotifyControlsPlus as PluginNative<typeof import("./native")>;
            if (!await native.selectSpeakerSong(contextUri, trackUri))
                throw new Error("Speaker bridge unavailable");
            this.refreshSoon?.();
        }

        playlistAccount() {
            return this.linkedSocket()?.accountId as string;
        }

        async fetchPlaylists(signal?: AbortSignal): Promise<Playlist[]> {
            const out: Playlist[] = [];
            const account = this.playlistAccount();
            for (let offset = 0; ; ) {
                signal?.throwIfAborted();
                if (account !== this.playlistAccount()) throw new Error("Account changed");
                const res: any = await this._call("get", "https://api.spotify.com/v1/me/playlists", { query: { limit: 50, offset } });
                signal?.throwIfAborted();
                if (account !== this.playlistAccount()) throw new Error("Account changed");
                out.push(...(res.body.items ?? []).filter(Boolean));
                if (!res.body.next || !res.body.items?.length) break;
                offset += res.body.items.length;
            }
            return out;
        }

        async search(q: string) {
            const res: any = await this._call("get", "https://api.spotify.com/v1/search", {
                query: { q, type: "track,album", limit: 10 }
            });
            return {
                tracks: (res.body.tracks?.items ?? []).filter((t: any) => t?.uri) as PlaylistTrack[],
                albums: (res.body.albums?.items ?? []).filter((a: any) => a?.uri) as Album[]
            };
        }

        async fetchAlbumTracks(id: string, offset = 0): Promise<TrackPage> {
            const res: any = await this._call("get", `https://api.spotify.com/v1/albums/${id}/tracks`, {
                query: { limit: 50, offset }
            });
            const items: any[] = res.body.items ?? [];
            return {
                tracks: items.filter(t => t?.uri),
                nextOffset: offset + items.length,
                hasMore: !!items.length && !!res.body.next
            };
        }

        async fetchPlaylistTracks(id: string, offset = 0): Promise<TrackPage> {
            const url = "https://api.spotify.com/v1/playlists/" + encodeURIComponent(id);
            const query = { limit: 50, offset };
            let res;
            try {
                res = await this._call("get", url + "/items", { query });
            } catch (e: any) {
                // Older Discord integrations can still expose the legacy read route.
                if (e?.status !== 404 && e?.status !== 405) throw e;
                res = await this._call("get", url + "/tracks", { query });
            }
            if (!Array.isArray(res.body?.items)) throw new Error("Invalid playlist response");
            const items: any[] = res.body.items ?? [];
            const tracks: PlaylistTrack[] = items
                .map(it => it?.item ?? it?.track)
                .filter(t => t?.uri?.startsWith("spotify:track:") && !t.is_local);

            return { tracks, nextOffset: offset + items.length, hasMore: !!items.length && !!res.body.next };
        }

        volumeRevision = 0;

        async controlSpeaker(route: string, query: any) {
            const native = VencordNative.pluginHelpers.SpotifyControlsPlus as PluginNative<typeof import("./native")>;
            const name = this.device?.name;
            const trackId = this.track?.id;
            const account = this.playlistAccount();
            if (!name || !trackId || !account || (this.speakerAccount && this.speakerAccount !== account))
                throw Object.assign(new Error(), { speaker: "Spotify player changed. Check the active device." });
            if (route === "/volume") {
                if (await native.speakerVolume(query.volume_percent, name, trackId)) return;
                throw Object.assign(new Error(), { speaker: "Speaker volume unavailable. Check the device and Plus settings → Connection." });
            }
            if (!await native.restrictedPlayback(route, query?.position_ms ?? query?.state, name, trackId))
                throw Object.assign(new Error(), { speaker: "Speaker command unconfirmed. Check the device and Plus settings → Connection." });
        }

        async _req(method: "post" | "get" | "put", route: string, data: any = {}) {
            const account = this.playlistAccount();
            const trackId = this.track?.id;
            const idleTrack = this.remembered ? trackId : undefined;
            const supported = IS_DISCORD_DESKTOP && !data.body && !data.query?.device_id
                && ["/next", "/previous", "/play", "/pause", "/seek", "/shuffle", "/repeat", "/volume"].includes(route);
            try {
                if (supported && this.device?.is_restricted && this.confirmedUntil > Date.now())
                    return await this.controlSpeaker(route, data.query);
                try {
                    return await this._call(method, API_BASE + route, data);
                } catch (e: any) {
                    // A remembered song can show full controls before Connect has an active device.
                    // Retry only an explicit rejection, never a timeout or an unconfirmed skip.
                    if (e?.status === 404 && !data.query?.device_id && (route === "/play" || (idleTrack && supported && route !== "/pause"))) {
                        if (!account || account !== this.playlistAccount()) throw e;
                        const deviceId = await this._deviceId();
                        if (!deviceId || account !== this.playlistAccount()
                            || (idleTrack && (!this.remembered || this.track?.id !== idleTrack))) throw e;
                        return await this._call(method, API_BASE + route, {
                            ...data, query: { ...data.query, device_id: deviceId }
                        });
                    }
                    if (!supported || e?.status !== 403 || e.body?.error?.message !== "Restricted device") throw e;
                    if (!account || account !== this.playlistAccount()) throw e;
                    const state = (await this._call("get", API_BASE)).body;
                    if (account !== this.playlistAccount() || !state?.device?.is_active || !state.device.is_restricted) throw e;
                    if (state.item?.type !== "track" || !state.item.id || state.item.id !== trackId || trackId !== this.track?.id)
                        throw Object.assign(new Error(), { speaker: "Spotify player changed. Check the active device." });
                    this.applyPlayback(state);
                    return await this.controlSpeaker(route, data.query);
                }
            } finally {
                this.refreshSoon?.();
            }
        }
    }

    const store = new SpotifyStore(FluxDispatcher, {
        SPOTIFY_PLAYER_STATE(e: PlayerState) {
            if (e.vcSpeakerSync) return;
            if (store.confirmedUntil > Date.now() && !e.device?.is_active) {
                return;
            }
            if (store.remembered && !e.device?.is_active && !e.track) return;
            store.remembered = false;
            store.speakerAccount = "";
            store.revision++;
            store.track = e.track && Array.isArray(e.track.artists) && e.track.artists.every(Boolean) ? e.track : null;
            if (!store.device?.is_restricted || store.confirmedUntil <= Date.now() || e.device?.id) store.device = e.device ?? null;
            store.isPlaying = e.isPlaying ?? false;
            store.volume = e.volumePercent ?? 0;
            store.repeat = e.actual_repeat || "off";
            store.shuffle = e.shuffle ?? false;
            store.position = e.position ?? 0;
            store.isSettingPosition = false;
            store.emitChange();
        },
        SPOTIFY_SET_DEVICES({ devices }: { devices: Device[]; }) {
            if (!Array.isArray(devices)) return;
            const active = devices.find(d => d?.is_active);
            if (store.confirmedUntil > Date.now() && !active) return;
            store.device = active ?? devices.find(Boolean) ?? null;
            store.emitChange();
        }
    });

    return store;
});
