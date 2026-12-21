/*
 * Vencord, a Discord client mod
 * SPDX-License-Identifier: GPL-3.0-or-later
 */
import { app, IpcMainInvokeEvent, safeStorage, shell } from "electron";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";

const client = "f8cdda0c977b4f8b9f6b50e4a325e3f5";
const redirect = "http://127.0.0.1:43821/callback";
const file = () => join(app.getPath("userData"), "vc-playlist-auth.bin");
let access = "";
let verifiedAccount = "";
let retryAt = 0;

function checkLimit(response: Response) {
    if (response.status === 429) {
        const seconds = Number(response.headers.get("retry-after"));
        retryAt = Date.now() + (Number.isFinite(seconds) && seconds > 0 ? seconds : 30) * 1000;
    }
    if (Date.now() < retryAt) throw new Error("Spotify rate limit. Wait " + Math.ceil((retryAt - Date.now()) / 1000) + " seconds.");
}

function forget() {
    access = "";
    verifiedAccount = "";
    rmSync(file(), { force: true });
}
let expires = 0;
let busy = false;
let cancelLogin: (() => void) | undefined;

function authorize(verifier: string) {
    const state = randomBytes(32).toString("hex");
    const query = new URLSearchParams({
        client_id: client, response_type: "code", redirect_uri: redirect, state,
        scope: "playlist-modify-private playlist-modify-public",
        code_challenge_method: "S256",
        code_challenge: createHash("sha256").update(verifier).digest("base64url")
    });
    return new Promise<string>((resolve, reject) => {
        const server = createServer((req, res) => {
            res.setHeader("Cache-Control", "no-store");
            res.setHeader("Content-Type", "text/plain; charset=utf-8");
            const url = new URL("http://127.0.0.1/" + req.url?.slice(1));
            if (req.method !== "GET" || req.headers.host !== "127.0.0.1:43821" ||
                url.pathname !== "/callback" || url.searchParams.get("state") !== state) {
                res.writeHead(400).end("Invalid callback");
                return;
            }
            const code = url.searchParams.get("code");
            res.end(code ? "Authorization received. Return to Discord to check the connection." : "Authorization cancelled.");
            finish(code);
        });
        const cancel = () => finish(null);
        cancelLogin = cancel;
        const timeout = setTimeout(cancel, 180000);
        function finish(code: string | null) {
            if (cancelLogin !== cancel) return;
            cancelLogin = undefined;
            clearTimeout(timeout);
            server.close();
            if (code) resolve(code);
            else reject(new Error("Sign-in cancelled, timed out or port 43821 unavailable."));
        }
        server.once("error", () => finish(null));
        server.listen(43821, "127.0.0.1", () => {
            if (cancelLogin !== cancel) return;
            shell.openExternal("https://accounts.spotify.com/authorize?" + query).catch(() => finish(null));
        });
    });
}

async function token(fields: Record<string, string>, account: string) {
    const response = await fetch("https://accounts.spotify.com/api/token", {
        method: "POST", body: new URLSearchParams({ client_id: client, ...fields }),
        signal: AbortSignal.timeout(15000), redirect: "error"
    });
    checkLimit(response);
    if (!response.ok) {
        if (fields.refresh_token && (response.status === 400 || response.status === 401)) {
            forget();
            throw new Error("Spotify authorization expired. Connect Spotify again.");
        }
        throw new Error("Spotify authorization failed. Try again.");
    }
    const data = await response.json() as { access_token: string; refresh_token?: string; expires_in: number; };
    if (!data.access_token || (!data.refresh_token && !fields.refresh_token)) throw new Error("Missing authorization.");
    const profile = await fetch("https://api.spotify.com/v1/me", {
        headers: { Authorization: "Bearer " + data.access_token },
        signal: AbortSignal.timeout(10000), redirect: "error"
    });
    checkLimit(profile);
    if (!profile.ok) throw new Error("Spotify authorization could not verify the account. Try reconnecting.");
    const user = await profile.json() as { id?: string; account_id?: string; };
    if (user.id !== account && user.account_id !== account) {
        if (fields.refresh_token) forget();
        throw new Error("Sign-in mismatch. Use the Spotify account linked to Discord.");
    }
    if (data.refresh_token) {
        const encrypted = safeStorage.encryptString(JSON.stringify({ account, refresh: data.refresh_token }));
        writeFileSync(file() + ".tmp", encrypted, { mode: 0o600 });
        renameSync(file() + ".tmp", file());
    }
    verifiedAccount = account;
    access = data.access_token;
    expires = Date.now() + (data.expires_in - 60) * 1000;
}

function saved(account: string) {
    if (!existsSync(file())) return;
    const data = JSON.parse(safeStorage.decryptString(readFileSync(file())));
    return data.account === account ? data.refresh as string : undefined;
}

export async function playlistAction(_event: IpcMainInvokeEvent, account: string, action: "status" | "connect" | "disconnect" | "add" | "remove", id = "", uri = "") {
    if (busy) return { error: "Another Spotify request is in progress." };
    if (!account || typeof account !== "string") return { error: "Connect Spotify in Discord first." };
    busy = true;
    try {
        if (action === "disconnect") {
            forget();
            return { connected: false };
        }
        if (!safeStorage.isEncryptionAvailable()) return { error: "Secure storage unavailable." };
        if (action === "status") return { connected: !!saved(account) };
        if (Date.now() < retryAt) return { error: "Spotify rate limit. Try again in " + Math.ceil((retryAt - Date.now()) / 1000) + " seconds." };
        if (action === "connect") {
            const verifier = randomBytes(48).toString("base64url");
            const code = await authorize(verifier);
            await token({ grant_type: "authorization_code", code, code_verifier: verifier, redirect_uri: redirect }, account);
            return { connected: true };
        }
        if ((action !== "add" && action !== "remove") || !/^[a-zA-Z0-9]{22}$/.test(id) || !/^spotify:track:[a-zA-Z0-9]{22}$/.test(uri))
            return { error: "Unsupported track or playlist." };
        const refresh = saved(account);
        if (!refresh) return { connected: false, error: "Connect Spotify first." };
        const renew = () => token({ grant_type: "refresh_token", refresh_token: saved(account)! }, account);
        if (!access || verifiedAccount !== account || Date.now() >= expires) await renew();
        const send = () => fetch("https://api.spotify.com/v1/playlists/" + id + "/items", {
            method: action === "remove" ? "DELETE" : "POST", headers: { Authorization: "Bearer " + access, "Content-Type": "application/json" },
            body: JSON.stringify(action === "remove" ? { items: [{ uri }] } : { uris: [uri] }), signal: AbortSignal.timeout(15000), redirect: "error"
        });
        let response = await send();
        if (response.status === 401) {
            await renew();
            response = await send();
        }
        checkLimit(response);
        if (response.status === 401) {
            forget();
            return { connected: false, error: "Connect Spotify again." };
        }
        if (!response.ok) return { error: "Spotify returned " + response.status + ". Check playlist access or reconnect." };
        return { connected: true };
    } catch (e) {
        if (e instanceof Error && /^(Sign-in mismatch|Spotify authorization expired)/.test(e.message))
            return { connected: false, error: e.message };
        return { error: e instanceof Error && /^(Sign-in|Spotify rate limit|Spotify authorization)/.test(e.message)
            ? e.message : "Request failed. Check Spotify before retrying." };
    } finally {
        busy = false;
    }
}

const bridgeHost = "127.0.0.1:43829";
const spotifyOrigin = "https://xpui.app.spotify.com";
let bridge: ReturnType<typeof createServer> | undefined;
let listener: ((message: string) => void) | undefined;
interface Command {
    message: string;
    id: string;
    delivered: boolean;
    finish(ok: boolean): void;
}
let pending: Command | undefined;
export type QueueOp = {
    kind: "read" | "jump" | "remove" | "move" | "next";
    uri?: string;
    uid?: string;
    version?: string;
    anchor?: string;
    after?: boolean;
};

let queueSerial = 0;

export async function getQueueSerial(_: IpcMainInvokeEvent) {
    return queueSerial;
}

interface DesktopInfo {
    queue?: {
        version: string;
        current: string;
        items: { uri: string; uid: string; name: string; artists: { name: string; uri: string; }[]; album?: { name: string; uri: string; }; }[];
    };
    accepted?: boolean;
    track: string;
    position: number;
    devices: { id: string; name: string; type: string; is_active: boolean; is_restricted: boolean; }[];
}

type DesktopJob = Command & { reply: (data: DesktopInfo) => void; write: boolean; };
const jobs: DesktopJob[] = [];

function clearJobs() {
    for (const job of jobs.splice(0)) job.finish(false);
}

export async function desktopConnect(_: IpcMainInvokeEvent, account: string, target = "", queueOp?: QueueOp) {
    if (queueOp && (target || !["read", "jump", "remove", "move", "next"].includes(queueOp.kind)
        || JSON.stringify(queueOp).length > 4096)) return null;
    const write = !!target || (!!queueOp && queueOp.kind !== "read");
    if (!canSend() || (!write && !online() && !listener) || jobs.filter(j => j.write === write).length >= (write ? 4 : 3) || typeof account !== "string" || !account || account.length > 256
        || typeof target !== "string" || target.length > 512) return null;
    return new Promise<DesktopInfo | null>(resolve => {
        const id = randomBytes(16).toString("hex");
        const finish = (data: DesktopInfo | null) => {
            clearTimeout(timer);
            const index = jobs.indexOf(job);
            if (index >= 0) jobs.splice(index, 1);
            resolve(data);
            deliver();
        };
        const timer = setTimeout(() => finish(null), 3500);
        const job: DesktopJob = {
            id, write, delivered: false, finish: () => finish(null), reply: finish,
            message: JSON.stringify({ id, account, target, queueOp, expires: Date.now() + 2900 })
        };
        jobs.push(job);
        deliver();
    });
}

let volume: Command | undefined;
const transport: Command[] = [];

function clearTransport() {
    for (const command of transport.slice()) command.finish(false);
}

function deliver() {
    // Preserve mutation order. A slow inventory lookup must not block a user action.
    const write = jobs.find(j => j.write);
    const read = jobs.find(j => !j.write);
    const command = pending ?? transport[0] ?? volume ?? write ?? read;
    if (!listener || !command || command.delivered) return;
    command.delivered = true;
    listener(command.message);
}

// Only the paired local extension can receive or acknowledge commands.
// Each response is signed for one client nonce, even if another process takes the port.

let monitor: ReturnType<typeof setInterval> | undefined;
let activeKey: string | undefined;
let lastContact = 0;
let startedAt = 0;
let portError = false;
let issue = "disabled";
const history: { time: number; state: string; }[] = [];

function online() {
    const age = Date.now() - lastContact;
    return !!bridge && !!lastContact && age >= 0 && age < 27000;
}

function record(state: string) {
    if (issue === state) return;
    issue = state;
    history.unshift({ time: Date.now(), state });
    history.length = Math.min(5, history.length);
}

// No process list or network discovery. Only inspect the applied extension on this PC.
function inspectBridge() {
    if (!monitor) return;
    if (online()) return record("connected");
    function unavailable(reason: string) {
        if (bridge) closeBridge();
        record(reason);
    }
    const path = join(app.getPath("appData"), "Spotify", "Apps", "xpui", "extensions", "vc-speaker.js");
    let key: string | undefined;
    try {
        if (!existsSync(path)) return unavailable("missing");
        key = readFileSync(path, "utf8").match(/const pairingKey = "([a-f0-9]{64})"/)?.[1];
    } catch { return unavailable("unreadable"); }
    if (!key) return unavailable("unpaired");
    if (bridge && activeKey !== key) closeBridge();
    if (!bridge) startBridge(key);
    record(portError ? "busy" : "waiting");
}

export function connectionStatus(_: IpcMainInvokeEvent, retry = false) {
    if (retry === true || (issue === "connected" && !online())) inspectBridge();
    return { state: online() ? "connected" : issue, lastContact, history: history.slice() };
}

let playbackSerial = 0;
const playbackListeners = new Set<() => void>();

// Carry only a change counter across IPC. The linked account supplies the actual playback data.
export async function waitForPlayback(_: IpcMainInvokeEvent, after: number) {
    if (after === playbackSerial) {
        await new Promise<void>(resolve => {
            const finish = () => {
                clearTimeout(timer);
                playbackListeners.delete(finish);
                resolve();
            };
            const timer = setTimeout(finish, 4000);
            playbackListeners.add(finish);
        });
    }
    return { serial: playbackSerial, connected: online() };
}

export function speakerBridge(_: IpcMainInvokeEvent, enabled: boolean) {
    if (!enabled) {
        cancelLogin?.();
        clearInterval(monitor);
        monitor = undefined;
        closeBridge();
        portError = false;
        record("disabled");
        return;
    }
    if (monitor || process.platform !== "win32") return;
    monitor = setInterval(inspectBridge, 15000);
    inspectBridge();
}

function closeBridge() {
    listener?.("");
    clearJobs();
    clearTransport();
    pending?.finish(false);
    volume?.finish(false);
    bridge?.close();
    bridge?.closeAllConnections();
    bridge = undefined;
    activeKey = undefined;
    lastContact = 0;
}

function startBridge(key: string) {
    startedAt = Date.now();
    activeKey = key;
    const sign = (text: string) => createHmac("sha256", key).update(text).digest("hex");
    const used = new Map<string, number>();
    const server = createServer((req, res) => {
        const match = req.url?.match(/^\/v1\/([a-f0-9]{32})\/(\d{13})\/(wait|change|queue|info-[a-f0-9]{32}|[a-f0-9]{32}-[01])\/([a-f0-9]{64})$/);
        const now = Date.now();
        for (const [nonce, time] of used) if (time < now - 30000) used.delete(nonce);
        if (req.method !== (match?.[3].startsWith("info-") ? "POST" : "GET") || req.headers.host !== bridgeHost || req.headers.origin !== spotifyOrigin || !match
            || Math.abs(now - Number(match[2])) > 30000 || used.has(match[1])
            || !timingSafeEqual(Buffer.from(match[4]), Buffer.from(sign(match.slice(1, 4).join("/"))))) {
            res.writeHead(403).end();
            return;
        }
        lastContact = now;
        record("connected");
        used.set(match[1], Number(match[2]));
        res.setHeader("Access-Control-Allow-Origin", spotifyOrigin);
        res.setHeader("Cache-Control", "no-store");
        if (match[3].startsWith("info-")) {
            const command = jobs.find(j => j.id === match[3].slice(5));
            if (!command?.delivered || match[3].slice(5) !== command.id || Number(req.headers["content-length"]) > 262144) {
                res.writeHead(403).end();
                return;
            }
            let raw = "";
            req.setEncoding("utf8");
            req.on("data", chunk => {
                raw += chunk;
                if (raw.length > 262144) req.destroy();
            });
            req.on("end", () => {
                try {
                    const { payload, signature } = JSON.parse(raw);
                    if (!jobs.includes(command) || typeof payload !== "string" ||
                        !timingSafeEqual(Buffer.from(signature as string), Buffer.from(sign(command.id + "/" + payload)))) throw Error();
                    const info = JSON.parse(payload);
                    if (!Array.isArray(info.devices) || info.devices.length > 128 ||
                        !info.devices.every((d: any) => typeof d.id === "string" && d.id.startsWith("desktop:") && d.id.length <= 520
                            && typeof d.name === "string" && typeof d.type === "string" && typeof d.is_active === "boolean"
                            && typeof d.is_restricted === "boolean")) throw Error();
                    if (info.queue && (!Array.isArray(info.queue.items) || info.queue.items.length > 100 ||
                        typeof info.queue.version !== "string" || typeof info.queue.current !== "string" ||
                        !info.queue.items.every((t: any) => typeof t.uid === "string" && typeof t.uri === "string" &&
                            typeof t.name === "string" && Array.isArray(t.artists) && t.artists.every((a: any) => typeof a.name === "string"))))
                        throw Error();
                    command.reply(info);
                    res.writeHead(204).end();
                } catch {
                    res.writeHead(403).end();
                }
            });
            return;
        }
        if (match[3] === "queue") {
            queueSerial++;
            res.writeHead(204).end();
            return;
        }
        if (match[3] === "change") {
            playbackSerial++;
            for (const notify of playbackListeners) notify();
            res.writeHead(204).end();
            return;
        }
        if (match[3] !== "wait") {
            const id = match[3].slice(0, 32);
            const command = id === pending?.id ? pending : id === transport[0]?.id ? transport[0] : jobs.find(j => j.id === id) ?? volume;
            if (command?.delivered && command.id === id) {
                command.finish(match[3].endsWith("-1"));
                deliver();
            }
            res.writeHead(204).end();
            return;
        }
        listener?.("");
        const send = (message: string) => {
            if (listener === send) listener = undefined;
            clearTimeout(timer);
            if (!message) res.writeHead(204).end();
            else res.end(JSON.stringify({ message, signature: sign(match[1] + "/" + message) }));
        };
        const timer = setTimeout(() => send(""), 20000);
        res.once("close", () => {
            clearTimeout(timer);
            // Normal responses clear listener in send(). A dropped wait means the client left.
            if (listener === send) {
                listener = undefined;
                lastContact = 0;
                startedAt = 0;
                record("waiting");
            }
        });
        listener = send;
        deliver();
    });
    server.maxConnections = 8;
    server.once("listening", () => {
        if (bridge !== server) return;
        portError = false;
        if (!online()) record("waiting");
    });
    server.on("error", () => {
        if (bridge !== server) return;
        portError = true;
        closeBridge();
        record("busy");
    });
    bridge = server;
    server.listen(43829, "127.0.0.1");
}

// Allow the first handshake, but never leave commands queued for an absent client.
function canSend() {
    return !!bridge && (online() || (!lastContact && Date.now() - startedAt < 3500));
}

export async function selectSpeakerSong(_event: IpcMainInvokeEvent, context: string, track?: string) {
    if (pending || transport.length || typeof context !== "string" || !/^spotify:(track|playlist|album):[a-zA-Z0-9]{22}$/.test(context)
        || (track !== undefined && (typeof track !== "string" || !/^spotify:track:[a-zA-Z0-9]{22}$/.test(track)))) return false;
    if (!canSend()) return false;
    volume?.finish(false);
    return new Promise<boolean>(resolve => {
        const id = randomBytes(16).toString("hex");
        const timer = setTimeout(() => pending?.finish(false), 8500);
        pending = {
            id, message: JSON.stringify({ id, context, track, expires: Date.now() + 7500 }), delivered: false,
            finish(ok) {
                clearTimeout(timer);
                pending = undefined;
                resolve(ok);
            }
        };
        deliver();
    });
}

// A slider change is short-lived. Never replay a backlog when Spotify reconnects.
export async function speakerVolume(_event: IpcMainInvokeEvent, percent: number, name: string, trackId: string) {
    if (pending || !Number.isInteger(percent) || percent < 0 || percent > 100
        || typeof name !== "string" || !name || name.length > 256
        || typeof trackId !== "string" || !/^[a-zA-Z0-9]{22}$/.test(trackId)) return false;
    if (!canSend()) return false;
    volume?.finish(false);
    return new Promise<boolean>(resolve => {
        const id = randomBytes(16).toString("hex");
        const message = JSON.stringify({ id, percent, name, trackId, expires: Date.now() + 1200 });
        const timer = setTimeout(() => volume?.finish(false), 1600);
        volume = {
            id, message, delivered: false,
            finish(ok) {
                clearTimeout(timer);
                volume = undefined;
                resolve(ok);
            }
        };
        deliver();
    });
}

export async function restrictedPlayback(_event: IpcMainInvokeEvent, action: string, value: unknown, name: string, trackId: string) {
    if (pending || transport.length >= 5 || typeof name !== "string" || !name || name.length > 256
        || typeof trackId !== "string" || !/^[a-zA-Z0-9]{22}$/.test(trackId)) return false;
    switch (action) {
        case "/next": case "/previous": case "/play": case "/pause":
            if (value != null) return false;
            break;
        case "/seek":
            if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > 86400000) return false;
            break;
        case "/shuffle":
            if (typeof value !== "boolean") return false;
            break;
        case "/repeat":
            if (value !== "off" && value !== "context" && value !== "track") return false;
            break;
        default: return false;
    }
    if (!canSend()) return false;
    return new Promise<boolean>(resolve => {
        const id = randomBytes(16).toString("hex");
        const message = JSON.stringify({ id, action, value, name, trackId, expires: Date.now() + 1800 });
        // A missing acknowledgement can mean a skip already happened. Never resend it.
        const timer = setTimeout(clearTransport, 2800);
        const command: Command = {
            id, message, delivered: false,
            finish(ok) {
                clearTimeout(timer);
                const index = transport.indexOf(command);
                if (index >= 0) transport.splice(index, 1);
                resolve(ok);
            }
        };
        transport.push(command);
        deliver();
    });
}
