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

import { definePluginSettings, SettingsStore } from "@api/Settings";
import { disableStyle, enableStyle } from "@api/Styles";
import ErrorBoundary from "@components/ErrorBoundary";
import { Devs } from "@utils/constants";
import definePlugin, { OptionType, type PluginNative } from "@utils/types";

import { type Options, Preferences } from "./Appearance";
import hoverOnlyStyle from "./hoverOnly.css?managed";
import { Player } from "./PlayerComponent";
import { clearPlaylistCache } from "./PlaylistBrowser";

// Run before Vencord registers patches. Only migrate the customized build.
const { plugins } = SettingsStore.plain;
const stock = plugins.SpotifyControls;
if (stock && !plugins.SpotifyControlsPlus && ("heartPlaylists" in stock || "privateItems" in stock || "showUnfiltered" in stock)) {
    plugins.SpotifyControlsPlus = { ...stock };
    const { hoverControls, useSpotifyUris, previousButtonRestartsTrack } = stock;
    plugins.SpotifyControls = { enabled: false, hoverControls, useSpotifyUris, previousButtonRestartsTrack };
    SettingsStore.markAsChanged();
} else if (stock?.enabled && plugins.SpotifyControlsPlus?.enabled) {
    // Both patch the same player. Prefer Plus if both are checked on startup.
    stock.enabled = false;
    SettingsStore.markAsChanged();
}

export const settings = definePluginSettings({
    appearance: { type: OptionType.CUSTOM, default: {} as Partial<Options> },
    heartPlaylists: {
        type: OptionType.CUSTOM,
        default: {} as Record<string, { id: string; name: string; }>
    },
    showUnfiltered: {
        type: OptionType.BOOLEAN,
        description: "Show unfiltered songs as your Spotify status by default",
        default: true
    },
    automaticPrivacy: {
        type: OptionType.BOOLEAN,
        description: "Hide Spotify activity for matching songs, albums and artists",
        default: true
    },
    privateItems: {
        type: OptionType.CUSTOM,
        default: {} as Record<string, string>
    },
    hoverControls: {
        description: "Show controls on hover",
        type: OptionType.BOOLEAN,
        default: false,
        onChange: v => toggleHoverControls(v)
    },
    alwaysShow: {
        type: OptionType.BOOLEAN,
        description: "Keep a slim player (play button + playlist browser) visible when nothing is playing",
        default: true
    },
    useSpotifyUris: {
        type: OptionType.BOOLEAN,
        description: "Open Spotify URIs instead of Spotify URLs. Will only work if you have Spotify installed and might not work on all platforms",
        default: false
    },
    previousButtonRestartsTrack: {
        type: OptionType.BOOLEAN,
        description: "Restart currently playing track when pressing the previous button if playtime is >3s",
        default: true
    }
});

function toggleHoverControls(value: boolean) {
    (value ? enableStyle : disableStyle)(hoverOnlyStyle);
}

export default definePlugin({
    name: "SpotifyControlsPlus",
    description: "Spotify player with synced lyrics, queue editing, speaker controls and privacy rules. Disable Plus before enabling SpotifyControls.",
    tags: ["Media", "Activity"],
    authors: [Devs.Ven, Devs.afn, Devs.KraXen72, Devs.Av32000, Devs.nin0dev],
    settings,
    settingsAboutComponent: Preferences,
    patches: [
        {
            find: "getActiveSocketAndDevice(){",
            replacement: {
                // The linked socket exists even before Discord sees an active Connect device.
                match: /hasConnectedAccount\(\)\{return Object\.keys\((\i)\)\.length>0\}/,
                replace: "$&vcLinkedSpotifySocket(id){return $1[id]?.connected?$1[id]:void 0}"
            }
        },
        {
            find: "#{intl::USER_PROFILE_ACCOUNT_POPOUT_BUTTON_A11Y_LABEL}",
            replacement: {
                // react.jsx)(AccountPanel, { ..., showTaglessAccountPanel: blah })
                match: /(?<=\i\.jsxs?\)\()(\i),{(?=[^}]*?userTag:\i,occluded:)/,
                // react.jsx(WrapperComponent, { VencordOriginal: AccountPanel, ...
                replace: "$self.PanelWrapper,{VencordOriginal:$1,"
            }
        },
        {
            find: ".PLAYER_DEVICES",
            replacement: [{
                // Adds POST and a Marker to the SpotifyAPI (so we can easily find it)
                match: /get:(\i)\.bind\(null,(\i\.\i)\.get\)/,
                replace: "post:$1.bind(null,$2.post),vcSpotifyMarker:1,$&"
            },
            {
                // Spotify Connect API returns status 202 instead of 204 when skipping tracks.
                // Discord rejects 202 which causes the request to send twice. This patch prevents this.
                match: /\b202===\i\.status\b/,
                replace: "false",
            }]
        },
        {
            find: 'repeat:"off"!==',
            replacement: [
                {
                    // Discord doesn't give you shuffle state and the repeat kind, only a boolean
                    match: /repeat:"off"!==(\i),/,
                    replace: "shuffle:arguments[2]?.shuffle_state??false,actual_repeat:$1,$&"
                },
                {
                    match: /(?<=artists\.filter\(\i=>).{0,10}\i\.id\)&&/,
                    replace: ""
                }
            ]
        },
    ],

    stop() {
        window.removeEventListener("vc-spotify-plus-playlist-changed", clearPlaylistCache);
        clearPlaylistCache();
        toggleHoverControls(false);
        if (IS_DISCORD_DESKTOP) void (VencordNative.pluginHelpers.SpotifyControlsPlus as PluginNative<typeof import("./native")>)?.speakerBridge?.(false).catch(console.error);
    },
    start() {
        window.addEventListener("vc-spotify-plus-playlist-changed", clearPlaylistCache);
        toggleHoverControls(settings.store.hoverControls);
        if (IS_DISCORD_DESKTOP) void (VencordNative.pluginHelpers.SpotifyControlsPlus as PluginNative<typeof import("./native")>)?.speakerBridge?.(true).catch(console.error);
    },

    PanelWrapper({ VencordOriginal, ...props }) {
        return (
            <>
                <ErrorBoundary
                    fallback={() => (
                        <div className="vc-spotify-plus-fallback">
                            <p>Failed to render Spotify Modal :(</p>
                            <p >Check the console for errors</p>
                        </div>
                    )}
                >
                    <Player />
                </ErrorBoundary>

                <VencordOriginal {...props} />
            </>
        );
    }
});
