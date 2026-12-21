/*
 * Vencord, a Discord client mod
 * SPDX-License-Identifier: GPL-3.0-or-later
 */
import { FluxStore } from "@vencord/discord-types";
import { findByPropsLazy, findStoreLazy } from "@webpack";
import { showToast, useEffect, useState, useStateFromStores } from "@webpack/common";

import { settings } from ".";
import type { PlaylistTrack, Track } from "./SpotifyStore";

interface Connection {
    id: string;
    type: string;
    revoked: boolean;
    showActivity: boolean;
}

export const accounts = findStoreLazy("ConnectedAccountsStore") as FluxStore & { getAccounts(): Connection[]; };
const actions = findByPropsLazy("setShowActivity");

export function asSong(t: Track): PlaylistTrack {
    return {
        uri: "spotify:track:" + t.id, name: t.name, artists: t.artists,
        album: t.album && { name: t.album.name, uri: "spotify:album:" + t.album.id }
    };
}

export function options(t: PlaylistTrack) {
    const items = [
        { key: t.uri, name: t.name, type: "song" },
        { key: t.album?.uri, name: t.album?.name, type: "album" },
        ...(t.artists ?? []).map(a => ({ key: a.uri || (a.id && "spotify:artist:" + a.id), name: a.name, type: "artist" }))
    ];
    return items.filter(i => i.name && i.key && /^spotify:(track|album|artist):[a-zA-Z0-9]{22}$/.test(i.key)) as { key: string; name: string; type: string; }[];
}

let accountId = "";
let previous = "";
let override: boolean | undefined;
let writing = false;
let last: boolean | undefined;
let desired = false;
let revision = 0;

async function apply() {
    if (writing) return;
    writing = true;
    try {
        while (accountId && desired !== last) {
            const target = accountId;
            const value = desired;
            const version = revision;
            try {
                await actions.setShowActivity("spotify", target, value);
                if (target === accountId) last = value;
            } catch {
                showToast({ text: "Spotify status update failed. Check your eye setting." });
                if (version === revision) break;
            }
        }
    } finally {
        writing = false;
    }
}

export function canSharePlayback(id: string, trackId: string) {
    return id === accountId && previous === trackId && desired && last === true
        && accounts.getAccounts().some(a => a.id === id && a.type === "spotify" && !a.revoked && a.showActivity);
}

export function usePrivacy(track: Track | null) {
    const { privateItems, automaticPrivacy, showUnfiltered } = settings.use(["privateItems", "automaticPrivacy", "showUnfiltered"]);
    const id = useStateFromStores([accounts], () => accounts.getAccounts().find(a => a.type === "spotify" && !a.revoked)?.id);
    const visible = useStateFromStores([accounts], () => accounts.getAccounts().find(a => a.type === "spotify" && a.id === id && !a.revoked)?.showActivity);
    const key = track?.id ?? "";
    const match = automaticPrivacy && track ? options(asSong(track)).find(i => privateItems[i.key]) : undefined;
    const [tick, update] = useState(0);

    useEffect(() => {
        const account = accounts.getAccounts().find(a => a.type === "spotify" && a.id === id && !a.revoked);
        if (!account || visible == null) {
            accountId = "";
            override = undefined;
            return;
        }
        if (accountId !== account.id) {
            accountId = account.id;
            last = visible;
            override = undefined;
        } else if (!writing && last !== visible) {
            // A manual change in Discord's Connections panel sets the default.
            last = visible;
            settings.store.showUnfiltered = visible;
            override = undefined;
        }
        if (previous !== key) {
            previous = key;
            override = undefined;
        }
        desired = key ? override ?? (settings.store.showUnfiltered && !match) : visible;
        revision++;
        void apply();
    }, [key, id, visible, match?.key, showUnfiltered, tick]);

    function toggle() {
        override = !(writing ? desired : visible);
        update(n => n + 1);
    }
    return { visible: !!visible, toggle, reason: !visible && override == null ? match?.name : undefined };
}
