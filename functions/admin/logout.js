import { expiredSessionCookie, isSameOrigin, jsonResponse, hasJsonContentType } from "../_shared/auth.js";

export async function onRequestPost({ request }) {
    if (!isSameOrigin(request)) return jsonResponse({ error: "Solicitud no autorizada." }, 403);
    if (!hasJsonContentType(request)) return jsonResponse({ error: "Tipo de contenido no permitido." }, 415);
    return jsonResponse({ success: true }, 200, { "Set-Cookie": expiredSessionCookie() });
}
