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

## Player shortcuts and recovery

- Hover over the player or focus its controls to reveal the gear. Customize colors, layout, button order, track information, lyrics and playback shortcuts. Drag sliders or scroll over them to adjust values.
- Click the cover to toggle blurred artwork. Shift-click to enlarge it.
- Click **−** beside the gear to minimize the player. Click the slim song row to restore it. Paused songs minimize automatically after five minutes by default. Change **Collapse after pausing** under **Playback and shortcuts**, or set it to zero to disable the timer. Resuming playback restores the player unless you minimized it manually.
- Open **Gear → Connection** for desktop pairing status and the last five connection changes. **Check again** retries immediately. The helper checks every 15 seconds while disconnected.
- If Spotify updates remove the applied extension, reapply your paired Spicetify setup and restart Spotify. Fully quit Discord from the system tray after updating the native helper.

## Windows setup

**Choose what you want first.** Everyone starts with steps 1–3. The other steps depend on the features you use.

| I want to… | What I need |
| --- | --- |
| Use the player, search, browse playlists, read lyrics or set privacy rules | Steps 1–3 and a Spotify account linked to Discord |
| Use the full device picker, control Sonos or jump, reorder and remove queue entries | Also complete [step 4](#4-pair-spotify-desktop) and keep Spotify running, minimized if you like |
| Add a song to a playlist or use the heart | Choose a playlist option in [step 2](#2-choose-your-playlist-access) before building, then [sign in once](#5-connect-playlist-editing) |

**Add to queue** uses the desktop pairing. **Add to playlist** saves a song to a playlist and needs Spotify's separate permission. You can use either feature without setting up the other.

## 1. Install the essentials

Use a Windows PC and a regular PowerShell window. These links go to the official downloads or instructions.

| Requirement | What to install or do |
| --- | --- |
| [Discord desktop](https://discord.com/download) | Install the Windows app and sign in. |
| [Spotify account](https://www.spotify.com/premium/) | Use Premium for full playback controls. In Discord, open **User Settings → Connections → Spotify** and link the account you listen with. |
| [Git for Windows](https://git-scm.com/downloads/win) | Accept the default installer options. Git downloads the Vencord source. |
| [Node.js](https://nodejs.org/en/download) | Choose the Windows LTS installer, version 22 or newer. It includes npm. |
| [pnpm](https://pnpm.io/installation) | Install the version used by this build with the command below. |
| [Vencord](https://docs.vencord.dev/installing/custom-plugins/) | Step 3 downloads and builds it with Plus included. You can skip the separate Vencord installer. |
| [Spotify for Windows](https://www.spotify.com/download/windows/) and [Spicetify CLI](https://spicetify.app/docs/getting-started) | Only for step 4. Use Spotify's standalone Windows installer. |
| [Spotify Developer Dashboard](https://developer.spotify.com/dashboard) | Only if you want playlist editing and need your own app. |

After installing Git and Node.js, open a **new** PowerShell window. Run each command separately.

```powershell
npm.cmd install --global pnpm@12.15.0
git --version
node --version
pnpm.cmd --version
```

You should see three version numbers. If a command is missing, reopen PowerShell after installation and try again.

### Download Plus

1. On this GitHub page, select **Code → Download ZIP**.
2. Right-click the ZIP and choose **Extract All**. Open the extracted folder containing `README.md`, `spotifyControls` and `spotify-csp.patch`.
3. Click the File Explorer address bar, type `powershell` and press **Enter**. Keep this window open for the remaining commands.

## 2. Choose your playlist access

**Just want to browse or play songs?** Skip to step 3. You do not need to create a Spotify developer app.

**Already invited to the included app?** Leave the files alone and continue to step 3. The included Client ID identifies the app. It does not sign you into anyone else's Spotify account. The app owner can invite a friend from **Dashboard → app → User Management** using the friend's Spotify account email. [Spotify's allowlist guide](https://developer.spotify.com/personal/documentation/web-api/concepts/user-management) explains why a successful sign-in can still be followed by a 403 error.

**Want your own app?** Do this before step 3 so your Client ID is included in the build.

1. Sign into the [Spotify Developer Dashboard](https://developer.spotify.com/dashboard) with your Spotify Premium account. Select **Create app**.
2. Enter a name such as `SpotifyControlsPlus` and a short description such as `Manage my Spotify playlists from Discord`. Select **Web API** if asked which API you plan to use.
3. Add this exact **Redirect URI** and save it. Keep `127.0.0.1`, the port and the path exactly as shown.

   ```text
   http://127.0.0.1:43821/callback
   ```

4. Open the app's **Settings** or **Basic Information** and copy the **Client ID**. You never need the Client Secret. This plugin uses Spotify's browser sign-in with PKCE.
5. In the extracted Plus folder, open [`spotifyControls/native.ts`](spotifyControls/native.ts) with Notepad. Find the line beginning with `const client =`. Replace only the text between the quotes with your Client ID, then save.

   ```ts
   const client = "YOUR_CLIENT_ID";
   ```

[Spotify's app setup guide](https://developer.spotify.com/personal/documentation/web-api/concepts/apps) · [Redirect URI rules](https://developer.spotify.com/personal/documentation/web-api/concepts/redirect_uri)

## 3. Build and enable Plus

Run the following in the PowerShell window opened in the extracted folder. Run **one line at a time** and stop if you see an error. These commands create a fresh `Vencord-Plus` folder in your Windows home folder. If that folder already exists, choose a different name on the second line.

```powershell
$plugin = (Get-Location).Path
$build = Join-Path $HOME "Vencord-Plus"
git clone https://github.com/Vendicated/Vencord.git $build
Set-Location $build
git switch -c spotify-plus 69557744dcd57933f60172bb725d8967eb2b1b9f
git apply --check "$plugin\spotify-csp.patch"
git apply "$plugin\spotify-csp.patch"
New-Item -ItemType Directory -Force src\userplugins
Copy-Item -LiteralPath "$plugin\spotifyControls" -Destination src\userplugins\spotifyControlsPlus -Recurse
pnpm.cmd install --frozen-lockfile
pnpm.cmd build --dev
```

The long Git ID selects the tested Vencord revision. The patch allows playlist artwork and lyrics to load. Plus goes in `src\userplugins` so the original SpotifyControls stays intact.

**Fully quit Discord** by right-clicking its icon in the Windows system tray and selecting **Quit Discord**. Run the following and select your Discord installation.

```powershell
pnpm.cmd inject
```

Reopen Discord. Under **User Settings → Vencord → Plugins**, search for `Spotify`. Enable **SpotifyControlsPlus**, turn off **SpotifyControls**, and restart Discord if prompted. Play a song and look above your Discord account panel.

**Keep the Vencord-Plus folder.** Discord loads your custom build from there. If you used the earlier custom player, Plus migrates your settings on first launch. Back up existing custom builds before switching.

## 4. Pair Spotify desktop

Skip this step if you only need the basic player. If your current pairing already works, keep it.

1. Install [Spotify desktop](https://www.spotify.com/download/windows/), open it, sign in and play a song. You can pause it afterward.
2. Install [Spicetify CLI](https://spicetify.app/docs/getting-started). With Windows Package Manager, run `winget install Spicetify.Spicetify`. Marketplace is optional.
3. Open a new PowerShell window and run `spicetify --version` to check the installation.
4. For a fresh setup, run these commands. Adjust the first line if you chose a different build folder. If you already use Spicetify themes or extensions, back up your configuration first. Applying this separate configuration can replace your active customizations.

```powershell
Set-Location "$HOME\Vencord-Plus"
$env:SPICETIFY_CONFIG = "$env:APPDATA\SpotifyControls-Spicetify"
New-Item -ItemType Directory -Force $env:SPICETIFY_CONFIG
spicetify config check_spicetify_update 0 inject_css 0 replace_colors 0 overwrite_assets 0 inject_theme_js 0 home_config 0 experimental_features 0 remove_rtl_rule 0 disable_sentry 0 disable_ui_logging 0
node .\src\userplugins\spotifyControlsPlus\spicetify\pair.cjs
spicetify config extensions vc-speaker.js
spicetify backup apply
```

Fully quit and reopen Spotify and Discord. Open the speaker menu and check that it shows your Spotify Connect devices. Keep Spotify running in the background for advanced controls.

The pairing script creates a private key on your PC. The extension communicates with Discord over a signed local connection on port 43829. **Keep the generated extension, credentials, settings and recovery ZIPs private.** Only the unpaired template belongs in Git.

## 5. Connect playlist editing

1. In Discord, right-click a song in Plus and choose **Add to playlist → Connect Spotify**.
2. In the browser, sign in with the same Spotify account you linked to Discord. Approve access to edit public and private playlists. Return to Discord.
3. Try adding one song to a playlist you own. The first time you click the heart, choose a destination playlist. You can change it later under **Vencord → Plugins → SpotifyControlsPlus**.

The heart adds or removes songs in your chosen playlist. Spotify's built-in **Liked Songs** library is separate.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| Only the original player appears | Check that `src\userplugins\spotifyControlsPlus\index.tsx` exists. Rebuild, inject the correct Discord installation and fully restart Discord. |
| Playlist sign-in works but editing returns 403 | Check the app's **User Management** list, the Spotify account used in the browser and whether you can edit that playlist. |
| Invalid redirect URI | Compare the Dashboard entry with step 2. Use the exact address without a trailing slash. |
| Changed your Client ID after building | Edit `src\userplugins\spotifyControlsPlus\native.ts` in the build folder, run `pnpm.cmd build --dev` there and fully restart Discord. Use **Disconnect playlist access** before signing in again if you previously connected another app. |
| Missing speakers or queue controls | Check that Spotify desktop is running and the paired extension is active. Spotify updates can require a fresh Spicetify apply. |

<details>
<summary>Optional checks for maintainers</summary>

Run from the Vencord build folder. The paired tests use a simulated player on a separate local port.

```powershell
Push-Location src\userplugins\spotifyControlsPlus
node tests/run.cjs
node tests/paired.cjs --local-test
Pop-Location
pnpm.cmd test:ts
```

Tested with Spotify 1.3.14.3042 and Spicetify CLI 2.46.7. Back up the user plugin separately because Vencord ignores `src/userplugins` in Git. Recheck the CSP patch and rebuild when updating Vencord.

</details>
