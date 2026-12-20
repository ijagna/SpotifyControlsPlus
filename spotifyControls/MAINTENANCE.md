# SpotifyControlsPlus v5.0

Install in src/userplugins/spotifyControlsPlus. Keep the original Vencord
SpotifyControls source unchanged. The first launch moves settings from the
legacy customized player. If both are enabled, Plus wins on startup.
To use the original player disable Plus, enable SpotifyControls and restart.

Keep the CSP changes for LRCLIB and playlist artwork. Speaker control and
full queue editing require Spotify desktop with the paired vc-speaker.js.
Use the local pair.cjs script for a new installation. Never publish a paired
extension. Preserve the existing OAuth storage location and keep backups private.

From the plugin directory run node tests/run.cjs and node tests/paired.cjs --local-test.
From the Vencord root run pnpm build --dev and pnpm test:ts.
Test cold start, speaker playback, queue editing, lyrics and both privacy overrides.
