// Pair locally using pair.cjs. Never share the generated copy.
(async () => {
    const pairingKey = "LOCAL_KEY";
    const bytes = s => new TextEncoder().encode(s);
    const hex = a => Array.from(new Uint8Array(a), b => b.toString(16).padStart(2, "0")).join("");
    const key = await crypto.subtle.importKey("raw", bytes(pairingKey), {name:"HMAC",hash:"SHA-256"}, false, ["sign"]);
    const sign = async text => hex(await crypto.subtle.sign("HMAC", key, bytes(text)));
    const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
    async function bounded(result, ms) {
        let timer;
        try {
            return await Promise.race([result, new Promise((_, reject) => {
                timer = setTimeout(() => reject(Error("Timeout")), ms);
            })]);
        } finally {
            clearTimeout(timer);
        }
    }
    async function request(action, body) {
        const nonce = hex(crypto.getRandomValues(new Uint8Array(16)));
        const route = nonce + "/" + Date.now() + "/" + action;
        const response = await fetch("http://127.0.0.1:43829/v1/" + route + "/" + await sign(route), {
            method:body ? "POST" : "GET", body, credentials:"omit", redirect:"error", signal:AbortSignal.timeout(25000)
        });
        if (!response.ok) throw Error("Unavailable");
        if (response.status === 204) return;
        const {message, signature} = await response.json();
        if (await sign(nonce + "/" + message) !== signature) throw Error("Unpaired");
        return JSON.parse(message);
    }
    // Use Spotify's filtered display order. Edits must still match its raw, unique entry IDs.
    function readQueue() {
        const {Player, Platform, Queue} = window.Spicetify;
        const api = Player.origin;
        const q = api.getQueue?.();
        if (!q?.current || !Array.isArray(q.queued) || !Array.isArray(q.nextUp) ||
            q.current.uri !== Player.data?.item?.uri) throw Error("Queue unavailable");
        const entries = [...q.queued, ...q.nextUp];
        const device = Platform.ConnectDevicesAPI?.getActiveDevice?.() ?? Platform.ConnectAPI?.getActiveDevice?.()
            ?? Platform.ConnectAPI?.getState?.()?.activeDevice;
        const key = JSON.stringify([String(Queue?.queueRevision ?? ""), device?.localIdentifier, device?.name,
            Platform.PlaybackAPI?._isLocal, q.current.uri, q.current.uid, entries.map(t=>[t.uid,t.uri])]);
        return {api, current:q.current.uri, key, entries, raw:Queue?.nextTracks};
    }
    async function queueAction(op, expires) {
        const {Player} = window.Spicetify;
        if (op.kind === "next") {
            if (!/^spotify:track:[a-zA-Z0-9]{22}$/.test(op.uri) || Date.now() > expires) throw Error();
            // Insert before the first manual entry. With no manual entries, Spotify
            // already gives an ordinary queue addition priority over the playlist.
            const api = Player.origin;
            const q = api.getQueue();
            if (!Array.isArray(q?.queued) || !q.current || q.current.uri !== Player.data?.item?.uri) throw Error();
            const first = q.queued[0];
            const tracks = [{uri:op.uri}];
            if (first) {
                if (!first.uid || !first.uri) throw Error();
                await api.insertIntoQueue(tracks, {before:{uid:first.uid,uri:first.uri}});
            } else {
                await api.addToQueue(tracks);
            }
            return {accepted:true};
        }
        const initial = readQueue();
        const version = await sign(initial.key);
        const {api, current, entries, raw, key} = readQueue();
        if (key !== initial.key || Date.now() > expires) throw Error();
        const safe = t => !!t.uid && entries.filter(v=>v.uid===t.uid).length===1 &&
            (!Array.isArray(raw) || (raw.filter(v=>v.contextTrack?.uid===t.uid).length===1 &&
                !raw.some(v=>v.contextTrack?.uri===t.uri && !v.contextTrack.uid)));
        if (op.kind === "read") {
            const items = entries.slice(0,100).map(t=>({
                uid:safe(t) ? t.uid : "", uri:t.uri, name:t.name || t.metadata?.title || "Unavailable",
                artists:(t.artists || []).slice(0,8).map(a=>({name:a.name,uri:a.uri})),
                album:t.album && {name:t.album.name,uri:t.album.uri}
            }));
            return {queue:{current, version, items}};
        }
        const t = entries.find(t=>t.uid===op.uid && t.uri===op.uri);
        if (version !== op.version || !t || !safe(t)) throw Error("Stale queue");
        const ref = {uri:t.uri,uid:t.uid};
        if (op.kind === "jump") await api.skipTo(ref);
        else if (op.kind === "remove") await api.removeFromQueue([ref]);
        else if (op.kind === "move") {
            const anchor = entries.find(v=>v.uid===op.anchor);
            if (!anchor || t===anchor || !safe(anchor)) throw Error();
            await api.reorderQueue([ref],{[op.after ? "after":"before"]:{uri:anchor.uri,uid:anchor.uid}});
        } else throw Error();
        return {accepted:true};
    }

    // Events carry no metadata. Check a cheap revision token if an event was missed.
    let lastQueue, notifying = false, dirtyQueue = false, retryQueue = 0;
    function queueToken() {
        const s = window.Spicetify;
        return s?.Queue?.queueRevision ?? s?.Player?.origin?.getQueue?.();
    }
    async function checkQueue() {
        if (notifying || Date.now() < retryQueue) return;
        try {
            const token = queueToken();
            if (!dirtyQueue && token === lastQueue) return;
            notifying = true;
            dirtyQueue = false;
            await request("queue");
            lastQueue = token;
        } catch {
            dirtyQueue = true;
            retryQueue = Date.now() + 3000;
        } finally { notifying = false; }
    }
    function queueChanged() {
        dirtyQueue = true;
        void checkQueue();
    }
    setInterval(checkQueue, 5000);

    // Only read Spotify's existing Connect inventory. Never initiate discovery or wake devices.
    async function desktopInfo({id, account, target, queueOp, expires}) {
        const {Platform, Player} = window.Spicetify;
        const user = await Platform.UserAPI?.getUser?.();
        if (!user?.username || user.username !== account || Date.now() > expires) throw Error();
        if (queueOp) {
            const result = await queueAction(queueOp, expires);
            const payload = JSON.stringify({devices:[], ...result});
            await request("info-" + id, JSON.stringify({payload, signature:await sign(id + "/" + payload)}));
            return;
        }
        const api = Platform.ConnectAPI;
        const source = Platform.ConnectDevicesAPI;
        const list = source?.getDevices?.() ?? api?.getDevices?.() ?? api?.getState?.()?.devices ?? [];
        const transfer = Platform.ConnectTransferAPI ?? api;
        const devices = list.filter(d => d?.name && !d.isSelf && !d.isSocialConnect && (d.localIdentifier || d.id))
            .slice(0,128).map(d => ({
                id:"desktop:" + (d.localIdentifier || d.id), name:d.name, type:String(d.type || "Speaker"),
                is_active:!!d.isActive, is_restricted:!!(d.isDisabled || d.isOffline || !transfer?.transferPlayback)
            }));
        if (target) {
            const device = devices.find(d => d.id === target);
            if (!device || device.is_restricted || Date.now() > expires) throw Error();
            if (!device.is_active) await transfer.transferPlayback(target.slice(8), {interactionId:crypto.randomUUID()});
        }
        const payload = JSON.stringify({devices, track:Player.isPlaying?.() === false ? Player.data?.item?.uri : "",
            position:Math.max(0, Math.round(Player.getProgress?.() || 0))});
        await request("info-" + id, JSON.stringify({payload, signature:await sign(id + "/" + payload)}));
    }
    async function changeVolume({ percent, name, trackId, expires }) {
        const { Platform, Player } = window.Spicetify;
        const api = Platform?.PlaybackAPI;
        if (!Number.isInteger(percent) || percent < 0 || percent > 100 || !name ||
            !Number.isFinite(expires) || Date.now() > expires || !api?.getVolume) return false;
        const level = await bounded(api.getVolume(), Math.max(0, expires - Date.now()));
        const device = Platform.ConnectAPI?.getActiveDevice?.();
        if (Date.now() > expires || api._isLocal !== false || device?.isSelf || device?.supportsVolume === false ||
            !Number.isFinite(level) || level < 0 || level > 1 || (device?.name && device.name !== name) ||
            Player.data?.item?.uri !== "spotify:track:" + trackId) return false;
        return (await bounded(Player.setVolume(percent / 100), Math.max(0, expires - Date.now()))) !== false;
    }
    async function transport({action, value, name, trackId, expires}) {
        const {Platform, Player} = window.Spicetify;
        const device = Platform.ConnectAPI?.getActiveDevice?.();
        if (!Number.isFinite(expires) || Date.now() > expires || !name || !trackId ||
            Platform.PlaybackAPI?._isLocal !== false || device?.isSelf || (device?.name && device.name !== name)) return false;
        const sameTrack = Player.data?.item?.uri === "spotify:track:" + trackId;
        if (!sameTrack && (action === "/seek" || (!device?.name && action !== "/next" && action !== "/previous"))) return false;

        // Use the same underlying methods as the wrapper, retaining their returned promises.
        const player = Player.origin;
        let result;
        switch (action) {
            case "/play": result = player.resume(); break;
            case "/pause": result = player.pause(); break;
            case "/next": result = player.skipToNext(); break;
            case "/previous": result = player.skipToPrevious(); break;
            case "/seek":
                if (!Number.isSafeInteger(value) || value < 0 || value > 86400000) return false;
                result = player.seekTo(value);
                break;
            case "/shuffle":
                if (typeof value !== "boolean") return false;
                result = player.setShuffle(value);
                break;
            case "/repeat": {
                const mode = ["off", "context", "track"].indexOf(value);
                if (mode < 0) return false;
                result = player.setRepeat(mode);
                break;
            }
            default: return false;
        }
        return (await bounded(result, 2000)) !== false;
    }
    // Events cover track and play state. Sampling catches remote seeks and mixer changes.
    let previous, pendingChange = false, sending = false, nextSend = 0;
    async function samplePlayback() {
        try {
            const {Player:p, Platform} = window.Spicetify || {};
            if (!p?.getProgress || !p.isPlaying) return;
            const now = performance.now();
            const playing = p.isPlaying();
            const position = p.getProgress();
            const state = JSON.stringify([p.data?.item?.uri, playing, Math.round(p.getVolume?.()*100),
                p.getShuffle?.(), p.getRepeat?.(), Platform?.ConnectAPI?.getActiveDevice?.()?.name]);
            if (!previous || previous.state !== state ||
                Math.abs(position - previous.position - (playing ? now - previous.time : 0)) > 900) {
                previous = {state, position, time:now};
                pendingChange = true;
            }
            if (!pendingChange || sending || now < nextSend) return;
            sending = true;
            pendingChange = false;
            nextSend = now + 450;
            try {
                await request("change");
            } catch {
                pendingChange = true;
                nextSend = performance.now() + 3000;
            } finally {
                sending = false;
            }
        } catch { /* Player may be initializing. Keep the command channel independent. */ }
    }
    let observed;
    setInterval(samplePlayback, 350);
    let connected = false;
    for (;;) {
        try {
            const player = window.Spicetify?.Player;
            if (!player?.origin?.play) { await delay(1500); continue; }
            if (observed !== player) {
                observed?.origin?.getEvents?.()?.removeListener?.("queue_update", queueChanged);
                observed?.removeEventListener?.("songchange", samplePlayback);
                observed?.removeEventListener?.("onplaypause", samplePlayback);
                observed = player;
                player.origin?.getEvents?.()?.addListener?.("queue_update", queueChanged);
                player.addEventListener?.("songchange", samplePlayback);
                player.addEventListener?.("onplaypause", samplePlayback);
                void samplePlayback();
            }
            const command = await request("wait");
            if (!connected) {
                connected = true;
                queueChanged();
                window.Spicetify.showNotification?.("SpotifyControlsPlus connected");
            }
            if (!command) continue;
            const {id,context,track,expires} = command;
            if ("account" in command) {
                // Keep listening for time-sensitive transport commands during the lookup.
                void desktopInfo(command).catch(() => request(id + "-0")).catch(() => {});
                continue;
            }
            if ("action" in command) {
                const accepted = await transport(command).catch(() => false);
                await request(id + (accepted ? "-1" : "-0"));
                continue;
            }
            if ("percent" in command) {
                const accepted = await changeVolume(command).catch(() => false);
                await request(id + (accepted ? "-1" : "-0"));
                continue;
            }
            if (Date.now() > expires || !/^spotify:(track|playlist|album):[a-zA-Z0-9]{22}$/.test(context)
                || (track && !/^spotify:track:[a-zA-Z0-9]{22}$/.test(track))) continue;
            let ok = false;
            try {
                const options = track ? {skipTo:{uri:track}} : {};
                ok = (await bounded(player.playUri(context, {featureIdentifier:context.split(":")[1],referrerIdentifier:"other"},options), 5500)) !== false;
            } catch {}
            await request(id + (ok ? "-1" : "-0"));
        } catch {
            connected = false;
            await delay(3000);
        }
    }
})();
