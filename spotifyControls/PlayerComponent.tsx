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

import "./spotifyStyles.css";

import { Flex } from "@components/Flex";
import { CopyIcon, EyeIcon, ImageIcon, LinkIcon, OpenExternalIcon } from "@components/Icons";
import { Paragraph } from "@components/Paragraph";
import { Span } from "@components/Span";
import { classNameFactory } from "@utils/css";
import { copyWithToast, openImageModal } from "@utils/discord";
import { classes } from "@utils/misc";
import { areArraysTheSame } from "@utils/react";
import { formatDuration } from "@utils/text";
import { ContextMenuApi, FluxDispatcher, Menu, React, Tooltip, useEffect, useState, useStateFromStores } from "@webpack/common";

import { settings } from ".";
import { change, rows, useOptions, useTheme } from "./Appearance";
import { Details, Marquee, middleClick, Ordered, useHotkeys } from "./Extras";
import { Heart } from "./Heart";
import { useLyrics } from "./Lyrics";
import { BrowserButtons, IdlePlayer, openActions } from "./PlaylistBrowser";
import { accounts as ConnectedAccountsStore, asSong, canSharePlayback, usePrivacy } from "./Privacy";
import { SeekBar } from "./SeekBar";
import { SpotifyStore, Track } from "./SpotifyStore";

const cl = classNameFactory("vc-spotify-plus-");

function Svg(path: string, label: string) {
    return () => (
        <svg
            className={cl("button-icon", label)}
            height="24"
            width="24"
            viewBox="0 0 24 24"
            fill="currentColor"
            aria-label={label}
            focusable={false}
        >
            <path d={path} />
        </svg>
    );
}

// KraXen's icons :yesyes:
// from https://fonts.google.com/icons?icon.style=Rounded&icon.set=Material+Icons
// older material icon style, but still really good
const PlayButton = Svg("M8 6.82v10.36c0 .79.87 1.27 1.54.84l8.14-5.18c.62-.39.62-1.29 0-1.69L9.54 5.98C8.87 5.55 8 6.03 8 6.82z", "play");
const PauseButton = Svg("M8 19c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2s-2 .9-2 2v10c0 1.1.9 2 2 2zm6-12v10c0 1.1.9 2 2 2s2-.9 2-2V7c0-1.1-.9-2-2-2s-2 .9-2 2z", "pause");
const SkipPrev = Svg("M7 6c.55 0 1 .45 1 1v10c0 .55-.45 1-1 1s-1-.45-1-1V7c0-.55.45-1 1-1zm3.66 6.82l5.77 4.07c.66.47 1.58-.01 1.58-.82V7.93c0-.81-.91-1.28-1.58-.82l-5.77 4.07c-.57.4-.57 1.24 0 1.64z", "previous");
const SkipNext = Svg("M7.58 16.89l5.77-4.07c.56-.4.56-1.24 0-1.63L7.58 7.11C6.91 6.65 6 7.12 6 7.93v8.14c0 .81.91 1.28 1.58.82zM16 7v10c0 .55.45 1 1 1s1-.45 1-1V7c0-.55-.45-1-1-1s-1 .45-1 1z", "next");
const Repeat = Svg("M7 7h10v1.79c0 .45.54.67.85.35l2.79-2.79c.2-.2.2-.51 0-.71l-2.79-2.79c-.31-.31-.85-.09-.85.36V5H6c-.55 0-1 .45-1 1v4c0 .55.45 1 1 1s1-.45 1-1V7zm10 10H7v-1.79c0-.45-.54-.67-.85-.35l-2.79 2.79c-.2.2-.2.51 0 .71l2.79 2.79c.31.31.85.09.85-.36V19h11c.55 0 1-.45 1-1v-4c0-.55-.45-1-1-1s-1 .45-1 1v3z", "repeat");
const Shuffle = Svg("M10.59 9.17L6.12 4.7c-.39-.39-1.02-.39-1.41 0-.39.39-.39 1.02 0 1.41l4.46 4.46 1.42-1.4zm4.76-4.32l1.19 1.19L4.7 17.88c-.39.39-.39 1.02 0 1.41.39.39 1.02.39 1.41 0L17.96 7.46l1.19 1.19c.31.31.85.09.85-.36V4.5c0-.28-.22-.5-.5-.5h-3.79c-.45 0-.67.54-.36.85zm-.52 8.56l-1.41 1.41 3.13 3.13-1.2 1.2c-.31.31-.09.85.36.85h3.79c.28 0 .5-.22.5-.5v-3.79c0-.45-.54-.67-.85-.35l-1.19 1.19-3.13-3.14z", "shuffle");

function Button(props: React.ButtonHTMLAttributes<HTMLButtonElement>) {
    return (
        <button
            className={cl("button")}
            {...props}
        >
            {props.children}
        </button>
    );
}

function CopyContextMenu({ name, type, path }: { type: string; name: string; path: string; }) {
    return (
        <Menu.Menu
            navId="vc-spotify-plus-menu"
            onClose={ContextMenuApi.closeContextMenu}
            aria-label={`Spotify ${type} Menu`}
        >
            <Menu.MenuItem
                id="vc-spotify-plus-copy-name"
                label={`Copy ${type} Name`}
                action={() => copyWithToast(name)}
                icon={CopyIcon}
                leadingAccessory={{ type: "icon", icon: CopyIcon }}
            />
            <Menu.MenuItem
                id="vc-spotify-plus-copy-link"
                label={`Copy ${type} Link`}
                action={() => copyWithToast("https://open.spotify.com" + path)}
                icon={LinkIcon}
                leadingAccessory={{ type: "icon", icon: LinkIcon }}
            />
            <Menu.MenuItem
                id="vc-spotify-plus-open"
                label={`Open ${type} in Spotify`}
                action={() => SpotifyStore.openExternal(path)}
                icon={OpenExternalIcon}
                leadingAccessory={{ type: "icon", icon: OpenExternalIcon }}
            />
        </Menu.Menu>
    );
}

type Privacy = ReturnType<typeof usePrivacy>;

function SpotifyStatusToggle({ privacy }: { privacy: Privacy; }) {
    const { visible, toggle, reason } = privacy;
    return (
        <Tooltip text={reason ? "Hidden automatically · " + reason : "Toggle for this song · Right-click for privacy"}>
            {props => (
                <Button {...props}
                    className={classes(cl("button"), cl("status"), cl(visible ? "status-on" : "status-off"), reason && "vc-private-rule")}
                    role="switch" aria-checked={visible} aria-label="Toggle Spotify status for this song"
                    onClick={toggle} onContextMenu={e => openActions(e, null)}>
                    <EyeIcon className={cl("button-icon")} />
                </Button>
            )}
        </Tooltip>
    );
}

const VOLUME_PATH = "M3 9v6h4l5 5V4L7 9H3zm13.5 3c0-1.77-1.02-3.29-2.5-4.03v8.05c1.48-.73 2.5-2.25 2.5-4.02zM14 3.23v2.06c2.89.86 5 3.54 5 6.71s-2.11 5.85-5 6.71v2.06c4.01-.91 7-4.49 7-8.77s-2.99-7.86-7-8.77z";

function VolumeControl() {
    const volume = useStateFromStores([SpotifyStore], () => SpotifyStore.volume);

    // Follow the slider while dragging; fall back to the store once Spotify confirms (or rejects) the change
    const [local, setLocal] = useState<number | null>(null);
    const device = useStateFromStores([SpotifyStore], () => SpotifyStore.device?.id ?? SpotifyStore.device?.name);
    useEffect(() => setLocal(null), [volume, device]);

    const pending = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    useEffect(() => () => clearTimeout(pending.current), []);
    const send = React.useCallback((v: number) => {
        clearTimeout(pending.current);
        const account = SpotifyStore.playlistAccount();
        const { id, name } = SpotifyStore.device ?? {};
        pending.current = setTimeout(() => {
            if (id !== SpotifyStore.device?.id || name !== SpotifyStore.device?.name || account !== SpotifyStore.playlistAccount()) {
                setLocal(null);
                return;
            }
            SpotifyStore.setVolume(v)?.catch(e => { setLocal(null); SpotifyStore.reportError(e); });
        }, 150);
    }, []);

    const value = local ?? volume;
    const slider = React.useRef<HTMLInputElement>(null);
    const o = useOptions();
    const latest = React.useRef(value);
    latest.current = value;
    useEffect(() => {
        const el = slider.current;
        if (!o.wheel || !el) return;
        function wheel(e: WheelEvent) {
            if (e.ctrlKey || !e.deltaY) return;
            e.preventDefault();
            e.stopPropagation();
            const v = Math.max(0, Math.min(100, latest.current - Math.sign(e.deltaY) * o.step));
            if (v === latest.current) return;
            latest.current = v;
            setLocal(v);
            send(v);
        }
        el.addEventListener("wheel", wheel, { passive: false });
        return () => el.removeEventListener("wheel", wheel);
    }, [o.wheel, o.step, o.hidden, send]);
    if (rows[2].every(name => o.hidden.includes(name))) return null;

    return (
        <div className={cl("volume")}><Ordered row={2}>
            <button className="vc-spotify-plus-device-button" title="Connect to a device" aria-label="Connect to a device"
                onClick={() => window.dispatchEvent(new Event("vc-spotify-plus-devices"))}>
                <svg className={cl("volume-icon")} width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden>
                <path d={VOLUME_PATH} />
                </svg>
            </button>
            <><input ref={slider}
                className={cl("volume-slider")}
                type="range"
                min={0}
                max={100}
                value={value}
                aria-label="Volume"
                style={{ "--vc-spotify-plus-fill": `${value}%` } as React.CSSProperties}
                onChange={e => {
                    const v = Number(e.currentTarget.value);
                    setLocal(v);
                    send(v);
                }}
            />
            {o.percent && <small>{value}%</small>}</>
            <Heart /></Ordered>
        </div>
    );
}

function Controls({ privacy }: { privacy: Privacy; }) {
    const [isPlaying, shuffle, repeat] = useStateFromStores(
        [SpotifyStore],
        () => [SpotifyStore.isPlaying, SpotifyStore.shuffle, SpotifyStore.repeat] as const,
        [],
        areArraysTheSame
    );

    const o = useOptions();
    if (rows[1].every(name => o.hidden.includes(name))) return null;

    const [nextRepeat, repeatClassName] = (() => {
        switch (repeat) {
            case "off": return ["context", "repeat-off"] as const;
            case "context": return ["track", "repeat-context"] as const;
            case "track": return ["off", "repeat-track"] as const;
            default: throw new Error(`Invalid repeat state ${repeat}`);
        }
    })();

    // the 1 is using position absolute so it does not make the button jump around
    return (
        <Flex className={cl("button-row")} gap="0"><Ordered row={1}>
            <Button
                className={classes(cl("button"), cl("shuffle"), cl(shuffle ? "shuffle-on" : "shuffle-off"))}
                onClick={() => SpotifyStore.setShuffle(!shuffle)}
            >
                <Shuffle />
            </Button>
            <Button onClick={() => {
                settings.store.previousButtonRestartsTrack && SpotifyStore.position > 3000 ? SpotifyStore.seek(0) : SpotifyStore.prev();
            }}>
                <SkipPrev />
            </Button>
            <Button onClick={() => SpotifyStore.setPlaying(!isPlaying)}>
                {isPlaying ? <PauseButton /> : <PlayButton />}
            </Button>
            <Button onClick={() => SpotifyStore.next().catch(SpotifyStore.reportError)}>
                <SkipNext />
            </Button>
            <Button
                className={classes(cl("button"), cl("repeat"), cl(repeatClassName))}
                onClick={() => SpotifyStore.setRepeat(nextRepeat)}
                style={{ position: "relative" }}
            >
                {repeat === "track" && <span className={cl("repeat-1")}>1</span>}
                <Repeat />
            </Button>
            <SpotifyStatusToggle privacy={privacy} /></Ordered>
        </Flex>
    );
}

function useDelayedControl(send: (value: number) => void, trackId?: string) {
    const timer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    useEffect(() => () => clearTimeout(timer.current), [trackId]);
    return (value: number) => {
        clearTimeout(timer.current);
        const account = SpotifyStore.playlistAccount();
        const { id, name } = SpotifyStore.device ?? {};
        timer.current = setTimeout(() => {
            if (account !== SpotifyStore.playlistAccount() || id !== SpotifyStore.device?.id || name !== SpotifyStore.device?.name) return;
            if (trackId !== undefined && trackId !== SpotifyStore.track?.id) return;
            send(value);
        }, 300);
    };
}

function SpotifySeekBar() {
    const o = useOptions();
    const [tip, setTip] = useState<{ left: number; time: number } | null>(null);
    const { duration, id } = SpotifyStore.track!;
    const seek = useDelayedControl(v => SpotifyStore.seek(v), id);

    const [storePosition, isSettingPosition, isPlaying] = useStateFromStores(
        [SpotifyStore],
        () => [SpotifyStore.mPosition, SpotifyStore.isSettingPosition, SpotifyStore.isPlaying] as const,
        [],
        areArraysTheSame
    );

    const [position, setPosition] = useState(storePosition);

    useEffect(() => {
        if (!isSettingPosition) setPosition(SpotifyStore.position);
        if (isPlaying && !isSettingPosition) {
            const interval = setInterval(() => {
                setPosition(SpotifyStore.position);
            }, 1000);

            return () => clearInterval(interval);
        }
    }, [id, storePosition, isSettingPosition, isPlaying]);

    const onChange = (v: number) => {
        if (isSettingPosition) return;
        setPosition(v);
        seek(v);
    };

    return (
        <div id={cl("progress-bar")} data-round={o.rounded}
            onPointerLeave={() => setTip(null)}
            onPointerMove={e => {
                if (!o.preview) return;
                const bar = e.currentTarget.children[1]?.getBoundingClientRect();
                if (!bar?.width || e.clientX < bar.left || e.clientX > bar.right) return setTip(null);
                setTip({ left: e.clientX - e.currentTarget.getBoundingClientRect().left,
                    time: duration * (e.clientX - bar.left) / bar.width });
            }}>
            <Span
                size="xs"
                weight="medium"
                className={cl("progress-time") + " " + cl("time-left")}
                aria-label="Progress"
            >
                {formatDuration(position)}
            </Span>
            <SeekBar
                initialValue={position}
                minValue={0}
                maxValue={duration}
                onValueChange={onChange}
                asValueChanges={onChange}
                onValueRender={formatDuration}
            />
            <Span
                size="xs"
                weight="medium"
                className={cl("progress-time") + " " + cl("time-right")}
                aria-label={o.remaining ? "Remaining time" : "Total Duration"}
            >
                {o.remaining ? "-" + formatDuration(Math.max(0, duration - position)) : formatDuration(duration)}
            </Span>
            {o.preview && tip && <span className="scp-tip" style={{ left: tip.left }}>{formatDuration(tip.time)}</span>}
        </div>
    );
}


function AlbumContextMenu({ track }: { track: Track; }) {
    const adjustVolume = useDelayedControl(v => SpotifyStore.setVolume(v).catch(SpotifyStore.reportError));
    const volume = useStateFromStores([SpotifyStore], () => SpotifyStore.volume);

    return (
        <Menu.Menu
            navId="spotify-album-menu"
            onClose={() => FluxDispatcher.dispatch({ type: "CONTEXT_MENU_CLOSE" })}
            aria-label="Spotify Album Menu"
        >
            <Menu.MenuItem
                key="open-album"
                id="open-album"
                label="Open Album"
                action={() => SpotifyStore.openExternal(`/album/${track.album.id}`)}
                icon={OpenExternalIcon}
                leadingAccessory={{ type: "icon", icon: OpenExternalIcon }}
            />
            <Menu.MenuItem
                key="view-cover"
                id="view-cover"
                label="View Album Cover"
                // trolley
                action={() => openImageModal(track.album.image)}
                icon={ImageIcon}
                leadingAccessory={{ type: "icon", icon: ImageIcon }}
            />
            <Menu.MenuControlItem
                id="spotify-volume"
                key="spotify-volume"
                label="Volume"
                control={(props, ref) => (
                    <Menu.MenuSliderControl
                        {...props}
                        ref={ref}
                        value={volume}
                        minValue={0}
                        maxValue={100}
                        onChange={adjustVolume}
                    />
                )}
            />
        </Menu.Menu>
    );
}

function makeLinkProps(type: "Song" | "Artist" | "Album", condition: unknown, name: string, path: string) {
    if (!condition) return {};

    return {
        role: "link",
        onClick: () => SpotifyStore.openExternal(path),
        onContextMenu: e =>
            ContextMenuApi.openContextMenu(e, () => <CopyContextMenu type={type} name={name} path={path} />)
    } satisfies React.HTMLAttributes<HTMLElement>;
}

function Info({ track }: { track: Track; }) {
    const lyrics = useLyrics(track);
    const o = useOptions();
    const img = track?.album?.image;

    const [coverExpanded, setCoverExpanded] = useState(false);

    const i = (
        <>
            {img && (
                <img
                    id={cl("album-image")}
                    src={img.url}
                    alt="Album Image"
                    key={o.smooth ? img.url : "art"}
                    title={coverExpanded ? "Collapse artwork" : "Click to toggle blur · Shift-click to enlarge"}
                    onClick={e => {
                        if (coverExpanded || e.shiftKey) setCoverExpanded(!coverExpanded);
                        else change({ blur: !o.blur });
                    }}
                    onContextMenu={e => {
                        ContextMenuApi.openContextMenu(e, () => <AlbumContextMenu track={track} />);
                    }}
                />
            )}
        </>
    );

    if (coverExpanded && img)
        return (
            <div id={cl("album-expanded-wrapper")}>
                {i}
            </div>
        );

    return (
        <div id={cl("info-wrapper")}>
            {lyrics.panel}
            {i}
            <div id={cl("titles")}>
                <Paragraph
                    weight="semibold"
                    id={cl("song-title")}
                    className={cl("ellipoverflow")}
                    onMouseEnter={o.lyrics ? lyrics.enter : undefined}
                    onMouseLeave={lyrics.leave}
                    {...makeLinkProps("Song", track.id, track.name, `/track/${track.id}`)}
                    onAuxClick={e => middleClick(e, asSong(track))}
                    onContextMenu={e => openActions(e, asSong(track))}
                >
                    {o.scroll ? <Marquee>{track.name}</Marquee> : track.name}
                </Paragraph>
                {track.artists.some(a => a.name) && (
                    <Paragraph className={cl(["ellipoverflow", "secondary-song-info"])}>
                        <span className={cl("song-info-prefix")}>by&nbsp;</span>
                        {o.scroll ? <Marquee>{track.artists.map((a, i) => <React.Fragment key={a.id ?? i}>
                            {i > 0 && ", "}<span className={cl("artist")} {...makeLinkProps("Artist", a.id, a.name, "/artist/" + a.id)}>{a.name}</span>
                        </React.Fragment>)}</Marquee> : track.artists.map((a, i) => (
                            <React.Fragment key={a.name}>
                                <span
                                    className={cl("artist")}
                                    style={{ fontSize: "inherit" }}
                                    title={a.name}
                                    {...makeLinkProps("Artist", a.id, a.name, `/artist/${a.id}`)}
                                >
                                    {a.name}
                                </span>
                                {i !== track.artists.length - 1 && <span className={cl("comma")}>{", "}</span>}
                            </React.Fragment>
                        ))}
                    </Paragraph>
                )}
                {track.album?.name && (
                    <Paragraph className={cl(["ellipoverflow", "secondary-song-info"])}>
                        <span className={cl("song-info-prefix")}>on&nbsp;</span>
                        <span
                            id={cl("album-title")}
                            className={cl("album")}
                            style={{ fontSize: "inherit" }}
                            title={track.album.name}
                            {...makeLinkProps("Album", track.album.id, track.album.name, `/album/${track.album.id}`)}
                        >
                            {track.album.name}
                        </span>
                    </Paragraph>
                )}
            </div>
        </div>
    );
}

export function Player() {
    const track = useStateFromStores(
        [SpotifyStore],
        () => SpotifyStore.track,
        null,
        (prev, next) => prev?.id ? (prev.id === next?.id) : prev?.name === next?.name
    );

    const isDeviceActive = useStateFromStores(
        [SpotifyStore],
        () => SpotifyStore.remembered || !!SpotifyStore.device?.is_active
    );

    const isPlaying = useStateFromStores([SpotifyStore], () => SpotifyStore.isPlaying);
    const [minimized, setMinimized] = useState(false);
    const [autoMinimized, setAutoMinimized] = useState(false);

    const o = useOptions();
    const art = track?.album?.image?.url;
    const theme = useTheme(o, art);
    useHotkeys(o, !!track && isDeviceActive);

    useEffect(() => {
        setAutoMinimized(false);
        if (isDeviceActive && track && !isPlaying && o.idle) {
            const timeout = setTimeout(() => setAutoMinimized(true), 1000 * 60 * o.idle);
            return () => clearTimeout(timeout);
        }
    }, [isPlaying, o.idle, track?.id, isDeviceActive]);

    const { alwaysShow } = settings.use(["alwaysShow"]);
    const hasSpotifyAccount = useStateFromStores([ConnectedAccountsStore], () =>
        ConnectedAccountsStore.getAccounts().some(a => a.type === "spotify" && !a.revoked)
    );

    useEffect(() => hasSpotifyAccount ? SpotifyStore.watchPlayback() : undefined, [hasSpotifyAccount]);
    const privacy = usePrivacy(track);
    const speakerUpdate = useStateFromStores([SpotifyStore], () => SpotifyStore.speakerUpdate);
    useEffect(() => {
        SpotifyStore.syncSpeakerActivity(canSharePlayback);
    }, [speakerUpdate, privacy.visible, track, isPlaying]);
    if (!track || !isDeviceActive)
        return alwaysShow && hasSpotifyAccount ? <IdlePlayer /> : null;

    if (minimized || autoMinimized) return (
        <div id={cl("player")} className="scp-mini" style={theme}>
            <button type="button" title="Restore player" aria-label="Restore player" onClick={() => { setMinimized(false); setAutoMinimized(false); }}>
                {art && <img src={art} alt="" />}
                <span>{track.name}</span>
                <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
                    <path d="M3 10l5-5 5 5" stroke="currentColor" strokeWidth="2" fill="none" />
                </svg>
            </button>
        </div>
    );

    const exportTrackImageStyle = {
        ...theme,
        "--vc-spotify-plus-track-image": `url(${track?.album?.image?.url || ""})`,
    } as React.CSSProperties;

    return (
        <div id={cl("player")} style={exportTrackImageStyle} data-layout={o.layout} data-fade={o.smooth}
            data-tinted={o.palette !== "Spotify"}>
            {(o.blur || o.gradient) && <div key={o.smooth ? art : "tint"} className="scp-backdrop"
                data-blur={o.blur && !!art} data-tint={o.gradient} />}
            <button type="button" className={classes(cl("button"), "scp-settings-button", "scp-minimize")}
                aria-label="Minimize player" title="Minimize player" onClick={() => setMinimized(true)}>
                <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
                    <path d="M2 8h12" stroke="currentColor" strokeWidth="2" />
                </svg>
            </button>
            <BrowserButtons className={cl("browser-corner")} />
            <Info track={track} />
            {o.bars && isPlaying && <div className="scp-bars" aria-hidden><i /><i /><i /><i /></div>}
            {(o.album || o.device || o.upcoming || o.year || o.explicit) && <Details track={track} />}
            <SpotifySeekBar />
            <Controls privacy={privacy} />
            <VolumeControl />
        </div>
    );
}
