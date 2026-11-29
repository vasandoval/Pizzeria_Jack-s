import { readSession, isCurrentAdminSession, isSameOrigin, jsonResponse, hasJsonContentType } from "../../_shared/auth.js";
import { validSite, validMenu } from "../../_shared/validation.js";

const FILES = Object.freeze({ site: "data/site.json", menu: "data/menu.json" });
const MAX_CONTENT_BYTES = 400000;
const MAX_REQUEST_BYTES = 420000;

function githubConfig(env) {
    if (!env.GITHUB_TOKEN || !env.GITHUB_OWNER || !env.GITHUB_REPO || !env.GITHUB_BRANCH) return null;
    const owner = encodeURIComponent(env.GITHUB_OWNER);
    const repo = encodeURIComponent(env.GITHUB_REPO);
    return {
        endpoint: `https://api.github.com/repos/${owner}/${repo}/contents/`,
        headers: {
            Accept: "application/vnd.github+json",
            Authorization: `Bearer ${env.GITHUB_TOKEN}`,
            "X-GitHub-Api-Version": "2022-11-28",
            "User-Agent": "JACKS-Admin"
        }
    };
}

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

async function authorizedSession(request, env) {
    const session = await readSession(request, env.SESSION_SECRET);
    return session && await isCurrentAdminSession(session, env) ? session : null;
}

async function getGitHubFile(config, path, branch) {
    const response = await fetch(`${config.endpoint}${path}?ref=${encodeURIComponent(branch)}`, { headers: config.headers });
    if (!response.ok) return { response };
    const result = await response.json();
    if (typeof result.sha !== "string" || typeof result.content !== "string" || result.encoding !== "base64") {
        return { invalid: true };
    }
    try {
        const binary = atob(result.content.replace(/\s/g, ""));
        const bytes = Uint8Array.from(binary, char => char.charCodeAt(0));
        const content = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        return { sha: result.sha, content };
    } catch { return { invalid: true }; }
}

function validDocument(file, data) {
    return file === "site" ? validSite(data) : validMenu(data);
}

export async function onRequestGet({ request, env }) {
    if (!await authorizedSession(request, env)) return jsonResponse({ error: "Necesitas iniciar sesión." }, 401);
    const file = new URL(request.url).searchParams.get("file");
    const path = FILES[file];
    if (!path) return jsonResponse({ error: "Archivo no permitido." }, 400);
    const config = githubConfig(env);
    if (!config) return jsonResponse({ error: "Falta configurar GitHub en Cloudflare." }, 500);
    try {
        const current = await getGitHubFile(config, path, env.GITHUB_BRANCH);
        if (current.response) return jsonResponse({ error: current.response.status === 404 ? "El archivo no existe en la rama configurada." : "GitHub no permitió consultar el archivo." }, current.response.status === 404 ? 404 : 502);
        if (current.invalid) return jsonResponse({ error: "GitHub devolvió un archivo que no se pudo interpretar." }, 502);
        let data;
        try { data = JSON.parse(current.content); }
        catch { return jsonResponse({ error: "El archivo almacenado en GitHub no contiene JSON válido." }, 502); }
        if (!validDocument(file, data)) return jsonResponse({ error: "El archivo almacenado en GitHub no cumple la estructura requerida." }, 502);
        return jsonResponse({ success: true, file, sha: current.sha, content: data });
    } catch { return jsonResponse({ error: "No se pudo conectar con GitHub." }, 502); }
}

export async function onRequestPost({ request, env }) {
    if (!isSameOrigin(request)) return jsonResponse({ error: "Solicitud no autorizada." }, 403);
    if (!hasJsonContentType(request)) return jsonResponse({ error: "Tipo de contenido no permitido." }, 415);
    if (!await authorizedSession(request, env)) return jsonResponse({ error: "Necesitas iniciar sesión." }, 401);
    const config = githubConfig(env);
    if (!config) return jsonResponse({ error: "Falta configurar GitHub en Cloudflare." }, 500);

    let payload;
    try { payload = JSON.parse(await readLimitedText(request, MAX_REQUEST_BYTES)); }
    catch (error) {
        const tooLarge = error?.message === "body_too_large";
        return jsonResponse({ error: tooLarge ? "La solicitud es demasiado grande." : "Los datos enviados no son válidos." }, tooLarge ? 413 : 400);
    }
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) return jsonResponse({ error: "Los datos enviados no son válidos." }, 400);
    const path = FILES[payload.file];
    if (!path || typeof payload.content !== "string") return jsonResponse({ error: "Archivo o contenido no permitido." }, 400);
    if (new TextEncoder().encode(payload.content).length > MAX_CONTENT_BYTES) return jsonResponse({ error: "El archivo es demasiado grande." }, 413);
    if (typeof payload.expectedSha !== "string" || !/^[a-f0-9]{40}$/i.test(payload.expectedSha)) {
        return jsonResponse({ error: "No hay una versión de referencia válida. Recarga el archivo antes de guardar." }, 409);
    }

    let data;
    try { data = JSON.parse(payload.content); }
    catch { return jsonResponse({ error: "El contenido JSON tiene errores." }, 400); }
    if (!validDocument(payload.file, data)) return jsonResponse({ error: "La estructura contiene campos obligatorios ausentes, tipos incorrectos o valores no permitidos. No se guardaron los cambios." }, 422);

    try {
        const current = await getGitHubFile(config, path, env.GITHUB_BRANCH);
        if (current.response) {
            const code = current.response.status;
            const reason = code === 401 ? "el token de GitHub no es válido o venció"
                : code === 403 ? "el token de GitHub no tiene los permisos necesarios"
                : code === 404 ? "el token de GitHub no tiene acceso a este repositorio o el archivo no existe"
                : `GitHub respondió con el código ${code}`;
            return jsonResponse({ error: `No se pudo consultar el archivo en GitHub: ${reason}. Avisa a quien administra el sitio.` }, 502);
        }
        if (current.invalid) return jsonResponse({ error: "No se pudo verificar la versión actual del archivo." }, 502);
        if (current.sha !== payload.expectedSha) {
            return jsonResponse({ error: "El archivo cambió en GitHub desde que lo cargaste. Recarga la información y vuelve a aplicar tus cambios para evitar sobrescribir trabajo reciente." }, 409);
        }

        const body = {
            message: `Actualizar ${path} desde el administrador JACK'S`,
            content: toBase64(JSON.stringify(data, null, 2) + "\n"),
            branch: env.GITHUB_BRANCH,
            sha: current.sha
        };
        const saved = await fetch(`${config.endpoint}${path}`, {
            method: "PUT",
            headers: { ...config.headers, "Content-Type": "application/json" },
            body: JSON.stringify(body)
        });
        if (!saved.ok) {
            if (saved.status === 409) {
                return jsonResponse({ error: "GitHub detectó un conflicto de versión. Recarga el archivo antes de intentarlo de nuevo." }, 409);
            }
            if (saved.status === 422) {
                return jsonResponse({ error: "GitHub rechazó la actualización (HTTP 422). Revisa la rama configurada, sus reglas de protección y los permisos del token." }, 502);
            }
            if (saved.status === 401 || saved.status === 403) {
                return jsonResponse({ error: "No se pudo guardar: falta permiso de escritura en GitHub. Avisa a quien administra el sitio." }, 502);
            }
            return jsonResponse({ error: `GitHub no pudo guardar los cambios (HTTP ${saved.status}).` }, 502);
        }
        const result = await saved.json();
        const newSha = result?.content?.sha;
        if (typeof newSha !== "string" || !/^[a-f0-9]{40}$/i.test(newSha) || result?.content?.path !== path) {
            return jsonResponse({ error: "GitHub respondió al guardado, pero no devolvió una confirmación verificable del archivo." }, 502);
        }
        return jsonResponse({
            success: true,
            sha: newSha,
            commitUrl: typeof result?.commit?.html_url === "string" ? result.commit.html_url : null,
            message: "GitHub confirmó el guardado del archivo. Cloudflare deberá publicar el nuevo commit para reflejarlo en el sitio público."
        });
    } catch { return jsonResponse({ error: "No se pudo completar la operación con GitHub." }, 502); }
}

function toBase64(text) {
    const bytes = new TextEncoder().encode(text);
    let binary = "";
    for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, Math.min(i + 0x8000, bytes.length)));
    return btoa(binary);
}
