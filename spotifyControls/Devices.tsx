/*
 * Vencord, a Discord client mod
 * SPDX-License-Identifier: GPL-3.0-or-later
 */
import { sleep } from "@utils/misc";
import { React, showToast, useEffect, useRef, useState } from "@webpack/common";

import { SpotifyStore } from "./SpotifyStore";

export interface ConnectDevice {
    id: string | null;
    name: string;
    type: string;
    is_active: boolean;
    is_restricted?: boolean;
}

export function Devices({ close }: { close(): void; }) {
    const [devices, setDevices] = useState<ConnectDevice[]>([]);
    const [busy, setBusy] = useState(true);
    const [note, setNote] = useState("Looking for devices…");
    const alive = useRef(true);
    const [account] = useState(() => SpotifyStore.playlistAccount());

    async function load(target?: ConnectDevice) {
        setBusy(true);
        setNote(target ? "Connecting to " + target.name + "…" : "Looking for devices…");
        try {
            if (SpotifyStore.playlistAccount() !== account) throw new Error();
            if (target?.id) await SpotifyStore.transfer(target.id);
            for (const delay of target ? [350, 800, 1500] : [0]) {
                if (delay) await sleep(delay);
                if (!alive.current) return;
                if (SpotifyStore.playlistAccount() !== account) throw new Error("Account changed");
                const list = await SpotifyStore.fetchDevices();
                if (!alive.current) return;
                setDevices([...list].sort((a, b) => Number(b.is_active) - Number(a.is_active)));
                if (!target) {
                    setNote(list.length ? "" : "Open Spotify on a device and refresh.");
                    return;
                }
                if (list.some(d => d.id === target.id && d.is_active)) {
                    showToast({ text: "Connected to " + target.name, variant: "success" });
                    close();
                    return;
                }
            }
            setNote("Transfer not confirmed. Refresh to check.");
        } catch (e: any) {
            if (alive.current) setNote(e?.status === 403 ? "Spotify denied access. Check Premium and device availability."
                : e?.status === 429 ? "Spotify is busy. Try again later." : "Check your Spotify connection and refresh.");
        } finally {
            if (alive.current) setBusy(false);
        }
    }
    useEffect(() => {
        alive.current = true;
        load();
        return () => { alive.current = false; };
    }, []);

    return <>
        <div className="vc-spotify-plus-browser-header">
            <span className="vc-spotify-plus-browser-title">Connect to a device</span>
            <button className="vc-spotify-plus-button" disabled={busy} onClick={() => load()} aria-label="Refresh devices">↻</button>
            <button className="vc-spotify-plus-button" onClick={close} aria-label="Close devices">×</button>
        </div>
        {note && <div role="status" className="vc-spotify-plus-browser-note">{note}</div>}
        <div className="vc-spotify-plus-browser-list">
            {devices.map((d, i) => {
                const restricted = !d.id || d.is_restricted;
                return <button key={d.id ?? i} className="vc-spotify-plus-browser-row vc-connect-row" title={d.name}
                    aria-current={d.is_active} disabled={busy || restricted || d.is_active} onClick={() => load(d)}>
                    <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden>
                        {/computer|tv|cast/i.test(d.type)
                            ? <path d="M2 4h20v13H2zM12 17v4m-6 0h12" />
                            : <><rect x="6" y="2" width="12" height="20" rx="2" />
                                {/phone/i.test(d.type) ? <path d="M10 19h4" /> : <><circle cx="12" cy="15" r="3" /><circle cx="12" cy="7" r="1" /></>}</>}
                    </svg>
                    <span className="vc-spotify-plus-match">
                        <span className="vc-spotify-plus-browser-row-title">{d.name}</span>
                        <small>{d.is_active ? "Current device" : restricted ? "Unavailable" : d.type}</small>
                    </span>
                </button>;
            })}
        </div>
    </>;
}
