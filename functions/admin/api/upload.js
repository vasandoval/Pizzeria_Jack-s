import { readSession, isCurrentAdminSession, isSameOrigin, jsonResponse, hasJsonContentType } from "../../_shared/auth.js";

const MAX_IMAGE_BYTES = 1500000;
const MAX_REQUEST_BYTES = 2100000;
const FOLDER = "assets/Fotos";

async function readLimitedText(request, limit) {
    const declared = Number(request.headers.get("Content-Length") || 0);
    if (declared > limit) throw new Error("body_too_large");
    if (!request.body) throw new Error("empty_body");
    const reader = request.body.getReader();
    const chunks = [];
    let total = 0;
    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            total += value.byteLength;
            if (total > limit) {
                await reader.cancel();
                throw new Error("body_too_large");
            }
            chunks.push(value);
        }
    } finally { reader.releaseLock(); }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
}

// Solo se aceptan JPEG y PNG, comprobando los primeros bytes reales del archivo (no el nombre).
function detectType(bytes) {
    if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpg";
    const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    if (bytes.length > 8 && png.every((value, index) => bytes[index] === value)) return "png";
    return null;
}

function safeName(value) {
    const base = String(value || "")
        .normalize("NFD").replace(/[̀-ͯ]/g, "")
        .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
    return base || "imagen";
}

export async function onRequestPost({ request, env }) {
    if (!isSameOrigin(request)) return jsonResponse({ error: "Solicitud no autorizada." }, 403);
    if (!hasJsonContentType(request)) return jsonResponse({ error: "Tipo de contenido no permitido." }, 415);
    const session = await readSession(request, env.SESSION_SECRET);
    if (!session || !await isCurrentAdminSession(session, env)) return jsonResponse({ error: "Necesitas iniciar sesión." }, 401);
    if (!env.GITHUB_TOKEN || !env.GITHUB_OWNER || !env.GITHUB_REPO || !env.GITHUB_BRANCH) {
        return jsonResponse({ error: "Falta configurar GitHub en Cloudflare." }, 500);
    }

    let payload;
    try { payload = JSON.parse(await readLimitedText(request, MAX_REQUEST_BYTES)); }
    catch (error) {
        const tooLarge = error?.message === "body_too_large";
        return jsonResponse({ error: tooLarge ? "La imagen es demasiado grande." : "Los datos enviados no son válidos." }, tooLarge ? 413 : 400);
    }
    if (!payload || typeof payload !== "object" || Array.isArray(payload) || typeof payload.data !== "string" ||
        !/^[A-Za-z0-9+/]+={0,2}$/.test(payload.data)) {
        return jsonResponse({ error: "Los datos enviados no son válidos." }, 400);
    }

    let bytes;
    try {
        const binary = atob(payload.data);
        bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
    } catch { return jsonResponse({ error: "Los datos enviados no son válidos." }, 400); }
    if (bytes.length === 0 || bytes.length > MAX_IMAGE_BYTES) return jsonResponse({ error: "La imagen es demasiado grande." }, 413);
    const type = detectType(bytes);
    if (!type) return jsonResponse({ error: "Solo se permiten imágenes JPG o PNG." }, 415);

    const path = `${FOLDER}/${safeName(payload.name)}-${Date.now().toString(36)}.${type}`;
    try {
        const response = await fetch(
            `https://api.github.com/repos/${encodeURIComponent(env.GITHUB_OWNER)}/${encodeURIComponent(env.GITHUB_REPO)}/contents/${path}`,
            {
                method: "PUT",
                headers: {
                    Accept: "application/vnd.github+json",
                    Authorization: `Bearer ${env.GITHUB_TOKEN}`,
                    "X-GitHub-Api-Version": "2022-11-28",
                    "User-Agent": "JACKS-Admin",
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    message: `Subir imagen ${path} desde el administrador JACK'S`,
                    content: payload.data,
                    branch: env.GITHUB_BRANCH
                })
            }
        );
        if (!response.ok) {
            if (response.status === 401 || response.status === 403) {
                return jsonResponse({ error: "No se pudo subir la imagen: falta permiso de escritura en GitHub. Avisa a quien administra el sitio." }, 502);
            }
            return jsonResponse({ error: `GitHub no pudo guardar la imagen (HTTP ${response.status}).` }, 502);
        }
        const result = await response.json();
        if (result?.content?.path !== path) return jsonResponse({ error: "GitHub no confirmó que la imagen se guardó." }, 502);
        return jsonResponse({ success: true, path });
    } catch { return jsonResponse({ error: "No se pudo conectar con GitHub." }, 502); }
}
