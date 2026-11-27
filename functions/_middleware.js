import { readSession, isCurrentAdminSession, jsonResponse } from "./_shared/auth.js";

// Páginas públicas de acceso. Clave: ruta en minúsculas (sin barra final). Valor: archivo real.
// Solo se sirven por GET/HEAD. El POST de /admin/login lo atiende la Function login.js.
const PUBLIC_LOGIN_FILES = new Map([
    ["/admin/login.html", "/Admin/login.html"],
    ["/admin/login", "/Admin/login.html"],
    ["/admin/login.js", "/Admin/login.js"],
    ["/admin/login.css", "/Admin/login.css"]
]);
const LOGIN_PAGE = "/Admin/login.html";
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

// Normaliza la ruta SOLO para decidir si es administrativa (decodifica %XX, junta barras, minúsculas).
// Nunca se usa para redirigir.
function adminKey(pathname) {
    let decoded = pathname;
    try { decoded = decodeURIComponent(pathname); } catch { /* se usa la ruta tal cual */ }
    let key = decoded.replace(/\/{2,}/g, "/").toLowerCase();
    if (key.length > 1 && key.endsWith("/")) key = key.slice(0, -1);
    return key;
}

// Sirve un archivo estático directamente desde los assets de Pages, resolviendo internamente
// (sin exponer al navegador) la redirección de "URL limpia" (/x.html -> /x) que aplica Pages.
async function serveStatic(context, filePath) {
    const { request, env } = context;
    if (!env.ASSETS || typeof env.ASSETS.fetch !== "function") return context.next();
    const method = request.method.toUpperCase() === "HEAD" ? "HEAD" : "GET";
    let target = new URL(filePath, request.url);
    for (let hop = 0; hop < 3; hop++) {
        const response = await env.ASSETS.fetch(new Request(target.toString(), { method }));
        const location = response.headers.get("Location");
        if (!REDIRECT_STATUSES.has(response.status) || !location) return response;
        target = new URL(location, target);
    }
    return new Response("No se pudo cargar la página de acceso.", { status: 502, headers: { "Cache-Control": "no-store" } });
}

export async function onRequest(context) {
    const { request, env } = context;
    const key = adminKey(new URL(request.url).pathname);
    const isAdminPath = key === "/admin" || key.startsWith("/admin/");
    if (!isAdminPath) return context.next();

    const method = request.method.toUpperCase();

    // Endpoint de inicio de sesión (POST): lo atiende functions/admin/login.js.
    if (key === "/admin/login" && method === "POST") return context.next();

    // Página y recursos públicos del login (GET/HEAD). Se sirven directamente, sin redirecciones,
    // para evitar el ciclo entre /Admin/login.html, /Admin/login y /admin/login.
    if ((method === "GET" || method === "HEAD") && PUBLIC_LOGIN_FILES.has(key)) {
        return serveStatic(context, PUBLIC_LOGIN_FILES.get(key));
    }

    // Todo lo demás bajo /admin requiere sesión válida.
    const session = await readSession(request, env.SESSION_SECRET);
    if (session && await isCurrentAdminSession(session, env)) return context.next();

    if (key.startsWith("/admin/api/") || key === "/admin/logout") {
        return jsonResponse({ error: "Necesitas iniciar sesión." }, 401);
    }
    return new Response(null, {
        status: 302,
        headers: { Location: new URL(LOGIN_PAGE, request.url).toString(), "Cache-Control": "no-store" }
    });
}
