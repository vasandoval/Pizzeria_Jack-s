import { readSession, isCurrentAdminSession, jsonResponse } from "./_shared/auth.js";

export async function onRequest(context) {
    const { request, env } = context;
    const url = new URL(request.url);
    const pathname = url.pathname;
    const lower = pathname.toLowerCase();
    const isAdminPath = lower === "/admin" || lower.startsWith("/admin/");
    if (!isAdminPath) return context.next();

    const method = request.method.toUpperCase();
    const isFunctionPath = lower === "/admin/login" || lower === "/admin/logout" || lower.startsWith("/admin/api/");

    // Pages Functions están en /admin/* y los archivos estáticos viven en /Admin/*.
    // Normalizamos ambos casos sin alterar las rutas de las Functions.
    if (isFunctionPath && pathname !== lower) {
        return Response.redirect(new URL(lower, request.url).toString(), 308);
    }
    if (!isFunctionPath) {
        const canonicalPath = lower === "/admin" ? "/Admin/" : "/Admin" + pathname.slice(6);
        if (pathname !== canonicalPath) {
            return Response.redirect(new URL(canonicalPath, request.url).toString(), 308);
        }
    }

    const canonicalLower = new URL(request.url).pathname.toLowerCase();
    const isLoginPage = canonicalLower === "/admin/login.html";
    const isLoginAsset = canonicalLower === "/admin/login.js" || canonicalLower === "/admin/login.css";
    const isLoginEndpoint = canonicalLower === "/admin/login" && method === "POST";
    if ((isLoginPage || isLoginAsset) && ["GET", "HEAD"].includes(method)) return context.next();
    if (isLoginEndpoint) return context.next();

    const session = await readSession(request, env.SESSION_SECRET);
    if (session && await isCurrentAdminSession(session, env)) return context.next();

    if (canonicalLower.startsWith("/admin/api/") || canonicalLower === "/admin/logout") {
        return jsonResponse({ error: "Necesitas iniciar sesión." }, 401);
    }
    return Response.redirect(new URL("/Admin/login.html", request.url).toString(), 302);
}
