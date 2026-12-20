# SpotifyControlsPlus v5.0

A Vencord user plugin for Discord desktop on Windows. Control Spotify from the account panel, manage the queue and follow synced lyrics while Spotify runs in the background.

**Original plugin credit** — SpotifyControlsPlus is derived from [SpotifyControls](https://github.com/Vendicated/Vencord/tree/69557744dcd57933f60172bb725d8967eb2b1b9f/src/plugins/spotifyControls) by V (Vendicated), afn, KraXen72, Av32000 and nin0dev. Thanks to the original authors and the [Vencord contributors](https://github.com/Vendicated/Vencord). The original copyright notices and [GPL license](LICENSE) are included.

## Features

- Use the speaker button to switch Spotify Connect devices, including compatible speakers visible in Spotify desktop.
- Click a queue entry to jump directly to it. Drag to reorder, right-click to remove, or choose **Add to queue** on a song to put it next without interrupting playback.
- Search songs, albums and the tracks inside your playlists. Selecting a playlist result keeps its playlist context.
- Click the heart to choose a destination playlist on first use. Change it later under **Vencord → Plugins → SpotifyControlsPlus**.
- Follow synchronized lyrics in a movable, resizable window. Click a timed line to seek. Lyrics queries send song metadata to LRCLIB.
- Set privacy rules for artists, albums and songs. The eye overrides the current song until the track changes. These controls affect Discord activity.
- Share a song to the current channel, show controls on hover, or keep a slim player visible while idle.

## Installation

The repository folder `spotifyControls` contains **SpotifyControlsPlus**. Copy it into Vencord's **userplugins** directory as shown below. Leave the built-in `src/plugins/spotifyControls` intact.

Use Git, Node.js and pnpm. Start PowerShell in the root of this repository. The commands use the tested Vencord revision and a new sibling folder. Stop if any command fails.

```powershell
$plugin = (Get-Location).Path
git clone https://github.com/Vendicated/Vencord.git ..\Vencord-build
Set-Location ..\Vencord-build
git switch -c spotify-plus 69557744dcd57933f60172bb725d8967eb2b1b9f
git apply --check "$plugin\spotify-csp.patch"
git apply "$plugin\spotify-csp.patch"
New-Item -ItemType Directory -Force src\userplugins
Copy-Item -LiteralPath "$plugin\spotifyControls" -Destination src\userplugins\spotifyControlsPlus -Recurse
pnpm install --frozen-lockfile
Push-Location src/userplugins/spotifyControlsPlus
node tests/run.cjs
node tests/paired.cjs --local-test
Pop-Location
pnpm test:ts
pnpm build --dev
```

The CSP patch permits playlist artwork and lyrics requests. Fully quit Discord, run `pnpm inject`, select your Discord installation and keep the build folder in place. Link your Spotify account to Discord. Enable **SpotifyControlsPlus**, disable **SpotifyControls** and restart Discord. If both are enabled at startup, Plus takes priority. To switch back, disable Plus and enable the original player.

The first launch migrates settings from the earlier custom SpotifyControls build, including the heart destination and privacy rules. Keep a private copy of your settings before upgrading.

## Spotify desktop pairing

Advanced queue operations, the full device list and restricted speaker controls need Spotify desktop running with the paired Spicetify extension. Spotify can stay minimized. The tested configuration used standalone Spotify 1.3.14.3042 and Spicetify CLI 2.46.7. Spotify updates can change internal APIs.

If you already have the matching paired extension, keep it. For a fresh setup, install [Spicetify CLI](https://spicetify.app/) and sign into Spotify. With the CLI on PATH, run these commands from the Vencord build folder using a fresh configuration. If you already use Spicetify, preserve your existing configuration and extensions before applying changes.

```powershell
$env:SPICETIFY_CONFIG = "$env:APPDATA\SpotifyControls-Spicetify"
spicetify config check_spicetify_update 0 inject_css 0 replace_colors 0 overwrite_assets 0 inject_theme_js 0 home_config 0 experimental_features 0 remove_rtl_rule 0 disable_sentry 0 disable_ui_logging 0
node .\src\userplugins\spotifyControlsPlus\spicetify\pair.cjs
spicetify config extensions vc-speaker.js
spicetify backup apply
```

Fully restart Spotify and Discord. The helper communicates over a signed local connection on 127.0.0.1 port 43829. It uses Spotify's existing device list. The pairing script generates a private key locally. **Never upload the generated extension, credentials, settings or recovery ZIPs.** The repository includes only the unpaired template.

## Account access

Some playback actions require Spotify Premium. Playlist editing and heart changes use a separate Spotify authorization prompt. Sign in with the account linked to Discord. Your account must have access to the configured developer app. For a personal app, set the public client ID in `native.ts` and register `http://127.0.0.1:43821/callback` before building.

## Maintenance

Keep a separate backup of the user plugin. Vencord ignores `src/userplugins` in Git. Check the CSP patch against each new upstream version, repeat the tests and rebuild. Verify speaker playback, playlist editing, privacy and lyrics after updating.

