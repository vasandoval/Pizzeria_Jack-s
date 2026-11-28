import {
    getAdminPassword, comparePasswords, createSessionToken, sessionCookie,
    jsonResponse, isSameOrigin, hasJsonContentType
} from "../_shared/auth.js";

const attempts = new Map();
const WINDOW_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 8;

function tooManyAttempts(ip) {
    const now = Date.now();
    let current = attempts.get(ip);
    if (!current || current.resetAt <= now) current = { count: 0, resetAt: now + WINDOW_MS };
    current.count += 1;
    attempts.set(ip, current);
    if (attempts.size > 5000) {
        for (const [key, value] of attempts) if (value.resetAt <= now) attempts.delete(key);
        while (attempts.size > 5000) attempts.delete(attempts.keys().next().value);
    }
    return current.count > MAX_ATTEMPTS;
}

async function readSmallJson(request, maxBytes = 4096) {
    const declared = Number(request.headers.get("Content-Length") || 0);
    if (declared > maxBytes) throw new Error("body_too_large");
    if (!request.body) throw new Error("empty_body");
    const reader = request.body.getReader();
    const chunks = [];
    let total = 0;
    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            total += value.byteLength;
            if (total > maxBytes) {
                await reader.cancel();
                throw new Error("body_too_large");
            }
            chunks.push(value);
        }
    } finally { reader.releaseLock(); }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
}

export async function onRequestPost({ request, env }) {
    if (!isSameOrigin(request)) return jsonResponse({ error: "Solicitud no permitida." }, 403);
    if (!hasJsonContentType(request)) return jsonResponse({ error: "Tipo de contenido no permitido." }, 415);
    if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) return jsonResponse({ error: "Error de configuración del servidor." }, 500);

    const ip = request.headers.get("CF-Connecting-IP") || "unknown";
    if (tooManyAttempts(ip)) return jsonResponse({ error: "Demasiados intentos. Espera 10 minutos e inténtalo de nuevo." }, 429, { "Retry-After": "600" });

    try {
        const data = await readSmallJson(request);
        const email = typeof data?.email === "string" ? data.email.trim().toLowerCase() : "";
        const password = typeof data?.password === "string" ? data.password : "";
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || !password || password.length > 1024) {
            return jsonResponse({ error: "Correo o contraseña incorrectos." }, 401);
        }
        let users;

        try {
            users = JSON.parse(env.ADMIN_USERS || "{}");
        } catch {
            return jsonResponse({ error: "DIAG-1" }, 500);
        }

        if (!users || typeof users !== "object" || Array.isArray(users)) {
            return jsonResponse({ error: "DIAG-1" }, 500);
        }

        const allowed = String(env.ADMIN_EMAILS || "")
            .split(/[;,\s]+/)
            .map(v => v.trim().toLowerCase())
            .filter(Boolean);

        if (!allowed.includes(email)) {
            return jsonResponse({ error: "DIAG-2" }, 401);
        }

        const key = Object.keys(users).find(
            v => v.toLowerCase() === email
        );

        if (!key) {
            return jsonResponse({ error: "DIAG-3" }, 401);
        }

        const stored = users[key];

        if (typeof stored !== "string") {
            return jsonResponse({ error: "DIAG-4" }, 401);
        }

        const digest = await crypto.subtle.digest(
            "SHA-256",
            new TextEncoder().encode(stored)
        );

        const fingerprint = Array.from(new Uint8Array(digest))
            .map(b => b.toString(16).padStart(2, "0"))
            .join("")
            .slice(0, 16);

        if (!(await comparePasswords(password, stored))) {
            return jsonResponse({ error: `DIAG-5:${fingerprint}` }, 401);
        }
        attempts.delete(ip);
        const token = await createSessionToken(email, env.SESSION_SECRET, stored);
        return jsonResponse({ success: true }, 200, { "Set-Cookie": sessionCookie(token) });
    } catch (error) {
        const status = error?.message === "body_too_large" ? 413 : 400;
        return jsonResponse({ error: status === 413 ? "La solicitud es demasiado grande." : "No se pudo procesar el inicio de sesión." }, status);
    }
}
