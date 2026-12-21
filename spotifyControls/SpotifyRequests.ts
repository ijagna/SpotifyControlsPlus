/*
 * Vencord, a Discord client mod
 * SPDX-License-Identifier: GPL-3.0-or-later
 */
const pending = new Map<string, Promise<any>>();
const cooldown = new Map<string, number>();

export function retryDelay(headers: any) {
    const raw = headers?.get?.("retry-after") ?? headers?.["retry-after"] ?? headers?.["Retry-After"];
    const seconds = Number(raw);
    return Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds * 1000) : 30000;
}

export function request(account: string, key: string | null, send: () => Promise<any>) {
    const until = cooldown.get(account) ?? 0;
    if (until > Date.now()) return Promise.reject(Object.assign(new Error("Spotify rate limit"), { status: 429, retryAt: until }));
    const id = JSON.stringify([account, key]);
    if (until) cooldown.delete(account);
    if (key && pending.has(id)) return pending.get(id)!;
    // Bound even a Discord request that never settles. Never replay a write.
    let timer: ReturnType<typeof setTimeout>;
    const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("Spotify request timed out")), key ? 10000 : 15000);
    });
    const result = Promise.race([Promise.resolve().then(send), timeout]).catch(e => {
        const status = e?.status ?? e?.response?.status;
        if (status === 429) {
            const retryAt = Math.max(cooldown.get(account) ?? 0, Date.now() + retryDelay(e.response?.headers ?? e.headers));
            cooldown.set(account, retryAt);
            throw Object.assign(new Error("Spotify rate limit"), { status: 429, retryAt });
        }
        if (status && !e.status)
            throw Object.assign(new Error("Spotify request failed"), { status, body: e.response.body, cause: e });
        throw e;
    }).finally(() => { clearTimeout(timer); if (key) pending.delete(id); });
    if (key) pending.set(id, result);
    return result;
}
