const COOKIE_NAME = "jacks_admin_session";
const SESSION_DURATION = 8 * 60 * 60;
const encoder = new TextEncoder();

function encodeBase64Url(bytes) {
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
}
function decodeBase64Url(value) {
    if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error("Base64 inválido");
    const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
    const padding = "=".repeat((4 - normalized.length % 4) % 4);
    const binary = atob(normalized + padding);
    return Uint8Array.from(binary, char => char.charCodeAt(0));
}
async function getSigningKey(secret) {
    return crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}
// ADMIN_USERS puede llegar como texto JSON (variable de tipo Texto/Secreto) o ya como objeto (tipo JSON de Cloudflare).
export function parseAdminUsers(raw) {
    let value = raw ?? "{}";
    if (typeof value === "string") {
        value = JSON.parse(value.trim() || "{}");
        if (typeof value === "string") value = JSON.parse(value); // por si quedó entre comillas de más
    }
    return value;
}
export function getAdminPassword(email, env) {
    try {
        const users = parseAdminUsers(env.ADMIN_USERS);
        const normalized = email.trim().toLowerCase();
        const allowed = String(env.ADMIN_EMAILS || "").split(/[;,\s]+/).map(v => v.trim().toLowerCase()).filter(Boolean);
        if (!allowed.includes(normalized)) return null;
        const key = Object.keys(users).find(v => v.toLowerCase() === normalized);
        return key ? users[key] : null;
    } catch { return null; }
}
export function isAdminUser(email, env) { return typeof getAdminPassword(email, env) === "string"; }
async function credentialTag(passwordHash) {
    const digest = await crypto.subtle.digest("SHA-256", encoder.encode(passwordHash));
    return encodeBase64Url(new Uint8Array(digest));
}
export async function isCurrentAdminSession(session, env) {
    if (!session || typeof session.email !== "string" || typeof session.credentialTag !== "string") return false;
    const stored = getAdminPassword(session.email, env);
    if (typeof stored !== "string") return false;
    try {
        const expected = await credentialTag(stored);
        if (expected.length !== session.credentialTag.length) return false;
        let difference = 0;
        for (let i = 0; i < expected.length; i++) difference |= expected.charCodeAt(i) ^ session.credentialTag.charCodeAt(i);
        return difference === 0;
    } catch { return false; }
}

// Formato: pbkdf2$100000$base64url(salt)$base64url(hash). No acepta SHA-256 legado.
export async function comparePasswords(provided, stored) {
    if (typeof stored !== "string" || typeof provided !== "string") return false;
    const parts = stored.split("$");
    if (parts.length !== 4 || parts[0] !== "pbkdf2") return false;
    const iterations = Number(parts[1]);
    if (!Number.isInteger(iterations) || iterations < 100000 || iterations > 1000000) return false;
    let salt, expected;
    try {
        salt = decodeBase64Url(parts[2]);
        expected = decodeBase64Url(parts[3]);
    } catch { return false; }
    if (salt.length < 16 || expected.length !== 32) return false;
    let derived;
    try {
        const material = await crypto.subtle.importKey("raw", encoder.encode(provided), "PBKDF2", false, ["deriveBits"]);
        derived = new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations, hash: "SHA-256" }, material, 256));
    } catch (error) {
        // Fallo del runtime (no es una contraseña incorrecta): se distingue para no ocultarlo.
        console.error("PBKDF2 no disponible:", error?.name, error?.message);
        throw new Error("pbkdf2_unavailable");
    }
    let difference = derived.length ^ expected.length;
    for (let i = 0; i < derived.length; i++) difference |= derived[i] ^ expected[i];
    return difference === 0;
}
export async function createSessionToken(email, secret, passwordHash) {
    const issuedAt = Math.floor(Date.now() / 1000);
    const payload = {
        email: email.trim().toLowerCase(),
        credentialTag: await credentialTag(passwordHash),
        expiresAt: issuedAt + SESSION_DURATION,
        issuedAt
    };
    const encodedPayload = encodeBase64Url(encoder.encode(JSON.stringify(payload)));
    const key = await getSigningKey(secret);
    const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(encodedPayload));
    return `${encodedPayload}.${encodeBase64Url(new Uint8Array(signature))}`;
}
export async function readSession(request, secret) {
    if (!secret || secret.length < 32) return null;
    try {
        const cookies = request.headers.get("Cookie") || "";
        const cookie = cookies.split(";").map(v => v.trim()).find(v => v.startsWith(COOKIE_NAME + "="));
        if (!cookie) return null;
        const parts = cookie.slice(COOKIE_NAME.length + 1).split(".");
        if (parts.length !== 2) return null;
        const [payloadPart, signaturePart] = parts;
        const key = await getSigningKey(secret);
        const valid = await crypto.subtle.verify("HMAC", key, decodeBase64Url(signaturePart), encoder.encode(payloadPart));
        if (!valid) return null;
        const payload = JSON.parse(new TextDecoder().decode(decodeBase64Url(payloadPart)));
        const now = Math.floor(Date.now() / 1000);
        if (typeof payload.email !== "string" || payload.email !== payload.email.trim().toLowerCase() ||
            typeof payload.credentialTag !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(payload.credentialTag) ||
            !Number.isInteger(payload.expiresAt) || !Number.isInteger(payload.issuedAt) ||
            payload.issuedAt > now + 60 || payload.expiresAt <= now ||
            payload.expiresAt <= payload.issuedAt || payload.expiresAt - payload.issuedAt > SESSION_DURATION) return null;
        return payload;
    } catch { return null; }
}
export function sessionCookie(token) { return `${COOKIE_NAME}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${SESSION_DURATION}`; }
export function expiredSessionCookie() { return `${COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`; }
export function isSameOrigin(request) {
    const expectedOrigin = new URL(request.url).origin;
    const origin = request.headers.get("Origin");
    if (origin !== null) return origin === expectedOrigin;
    const referer = request.headers.get("Referer");
    if (!referer) return false;
    try { return new URL(referer).origin === expectedOrigin; }
    catch { return false; }
}
export function jsonResponse(data, status = 200, extraHeaders = {}) {
    return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...extraHeaders } });
}
export function hasJsonContentType(request) { return (request.headers.get("Content-Type") || "").split(";")[0].trim().toLowerCase() === "application/json"; }
