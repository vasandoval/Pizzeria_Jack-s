const $ = id => document.getElementById(id);
const editors = { menu: $("editorMenu"), fotos: $("editorFotos"), combos: $("editorCombos"), sobre: $("editorSobre"), inicio: $("editorInicio") };
const statuses = { menu: $("estado-menu"), fotos: $("estado-fotos"), combos: $("estado-combos"), sobre: $("estado-sobre"), inicio: $("estado-inicio") };
const MAX_COMBOS = 8;

let siteData = null;
let menuData = null;
let siteSha = null;
let menuSha = null;
let siteDirty = false;
let currentTab = "menu";
let menuDirty = false;
const sectionsOpen = new Set(["negocio"]);
const previews = new Map(); // ruta subida -> vista previa local inmediata

/* ---------- Utilidades ---------- */

async function requestJson(url, options = {}) {
    const response = await fetch(url, { credentials: "same-origin", cache: "no-store", ...options });
    const data = await response.json().catch(() => ({}));
    if (response.status === 401) { window.location.replace("/Admin/login.html"); throw new Error("La sesión expiró. Inicia sesión nuevamente."); }
    if (!response.ok) throw new Error(data.error || "No se pudo completar la solicitud.");
    return data;
}

function crear(tag, props = {}, text = "") {
    const node = document.createElement(tag);
    Object.entries(props).forEach(([key, value]) => { if (key === "className") node.className = value; else node.setAttribute(key, value); });
    if (text !== "") node.textContent = text;
    return node;
}

function mostrarEstado(element, message, tipo = "") {
    element.textContent = message;
    element.className = tipo;
    // Si hay un error, se acerca a la vista para que no pase desapercibido.
    if (tipo === "error" && message) element.scrollIntoView({ block: "center", behavior: "smooth" });
}

// Después de añadir un elemento nuevo, se lleva la vista y el cursor a su primer campo.
function enfocarUltimo(contenedor, selector) {
    const elementos = contenedor.querySelectorAll(selector);
    const ultimo = elementos[elementos.length - 1];
    if (!ultimo) return;
    const campoNuevo = ultimo.querySelector("input[type=text], textarea");
    ultimo.scrollIntoView({ block: "center", behavior: "smooth" });
    if (campoNuevo) campoNuevo.focus({ preventScroll: true });
}

function marcarCambio(tipo) {
    if (tipo === "site") siteDirty = true; else menuDirty = true;
}

window.addEventListener("beforeunload", event => {
    if (siteDirty || menuDirty) { event.preventDefault(); event.returnValue = ""; }
});

/* ---------- Campos de formulario ---------- */

function campo(label, value, onInput, { multiline = false, hint = "", placeholder = "", tipo = "site" } = {}) {
    const wrap = crear("label", { className: "campo" });
    wrap.append(crear("span", {}, label));
    const input = crear(multiline ? "textarea" : "input", multiline ? {} : { type: "text" });
    if (placeholder) input.setAttribute("placeholder", placeholder);
    input.value = value || "";
    input.addEventListener("input", () => { onInput(input.value); marcarCambio(tipo); });
    wrap.append(input);
    if (hint) wrap.append(crear("small", {}, hint));
    return wrap;
}

function urlVista(path) {
    return previews.get(path) || "/" + encodeURI(path);
}

async function prepararImagen(file) {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error("Elige una foto en formato JPG, PNG o WebP.");
    let bitmap;
    try { bitmap = await createImageBitmap(file); }
    catch { throw new Error("No se pudo leer la foto. Prueba con otra."); }
    const esPng = file.type === "image/png";
    const intentos = esPng
        ? [["image/png", 1600], ["image/png", 1000], ["image/jpeg", 1600], ["image/jpeg", 1000]]
        : [["image/jpeg", 1600], ["image/jpeg", 1200], ["image/jpeg", 900], ["image/jpeg", 700]];
    for (const [mime, max] of intentos) {
        const escala = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(bitmap.width * escala));
        canvas.height = Math.max(1, Math.round(bitmap.height * escala));
        const ctx = canvas.getContext("2d");
        if (mime === "image/jpeg") { ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, canvas.width, canvas.height); }
        ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        const blob = await new Promise(resolve => canvas.toBlob(resolve, mime, 0.85));
        if (blob && blob.size <= 1400000) {
            const base64 = await new Promise((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
                reader.onerror = () => reject(new Error("No se pudo leer la foto."));
                reader.readAsDataURL(blob);
            });
            return { base64, preview: URL.createObjectURL(blob) };
        }
    }
    throw new Error("La foto es demasiado pesada. Prueba con una más pequeña.");
}

function campoImagen(label, value, onChange, nombreBase, tipo = "site", puedeQuitar = true) {
    const wrap = crear("div", { className: "campo" });
    wrap.append(crear("span", { style: "display:block;margin-bottom:6px;font-size:14px;font-weight:bold;" }, label));
    const row = crear("div", { className: "imagen-campo" });
    const vista = crear("div", { className: "vista" });
    const controles = crear("div", { className: "controles" });
    const estado = crear("div", { className: "estado-imagen", role: "status" });
    const input = crear("input", { type: "file", accept: "image/jpeg,image/png,image/webp", className: "oculto", "aria-label": `Elegir foto: ${label}` });
    const cambiar = crear("button", { type: "button", className: "boton-secundario boton-pequeno" }, value ? "Cambiar foto" : "Elegir foto");
    const quitar = crear("button", { type: "button", className: "boton-peligro boton-pequeno" }, "Quitar foto");

    function pintar() {
        vista.replaceChildren();
        if (value) {
            const img = crear("img", { alt: "" });
            img.addEventListener("error", () => { vista.replaceChildren(document.createTextNode("Vista previa no disponible aún")); });
            img.src = urlVista(value);
            vista.append(img);
        } else vista.append(document.createTextNode("Sin foto"));
        cambiar.textContent = value ? "Cambiar foto" : "Elegir foto";
        quitar.hidden = !value || !puedeQuitar;
    }
    cambiar.addEventListener("click", () => input.click());
    quitar.addEventListener("click", () => { value = ""; onChange(""); marcarCambio(tipo); estado.textContent = ""; pintar(); });
    input.addEventListener("change", async () => {
        const file = input.files && input.files[0];
        input.value = "";
        if (!file) return;
        cambiar.disabled = true; quitar.disabled = true;
        estado.className = "estado-imagen"; estado.textContent = "Subiendo foto...";
        try {
            const prepared = await prepararImagen(file);
            const result = await requestJson("/admin/api/upload", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ name: nombreBase || file.name.replace(/\.[^.]+$/, ""), data: prepared.base64 })
            });
            previews.set(result.path, prepared.preview);
            value = result.path; onChange(result.path); marcarCambio(tipo);
            estado.textContent = "Foto subida. Recuerda pulsar “Guardar” para publicarla.";
        } catch (error) { estado.className = "estado-imagen error"; estado.textContent = error.message; }
        finally { cambiar.disabled = false; quitar.disabled = false; pintar(); }
    });
    controles.append(cambiar, quitar, input, estado);
    row.append(vista, controles);
    wrap.append(row);
    pintar();
    return wrap;
}

function seccion(id, titulo, ayuda) {
    const details = crear("details", { className: "seccion" });
    if (sectionsOpen.has(id)) details.open = true;
    details.addEventListener("toggle", () => { if (details.open) sectionsOpen.add(id); else sectionsOpen.delete(id); });
    const summary = crear("summary", {}, titulo);
    if (ayuda) summary.append(crear("small", {}, ayuda));
    const cuerpo = crear("div", { className: "seccion-cuerpo" });
    details.append(summary, cuerpo);
    return { details, cuerpo };
}

/* ---------- Información del sitio ---------- */

function prepararSite() {
    const d = siteData;
    d.brand = d.brand || {}; d.brand.socialLinks = d.brand.socialLinks || {};
    d.home = d.home || {}; d.home.hero = d.home.hero || {};
    d.home.featuredProduct = d.home.featuredProduct || {};
    d.home.combos = Array.isArray(d.home.combos) ? d.home.combos : [];
    d.about = d.about || {}; d.about.intro = d.about.intro || {}; d.about.story = d.about.story || {};
    if (!Array.isArray(d.about.story.paragraphs)) d.about.story.paragraphs = [];
    d.contact = d.contact || {};
    return d;
}

function dibujarInicio() {
    const d = prepararSite();
    const box = editors.inicio; box.replaceChildren();

    const negocio = seccion("negocio", "Datos del negocio", "Nombre, logo, WhatsApp y redes sociales");
    negocio.cuerpo.append(
        campo("Nombre de la pizzería", d.brand.name, v => d.brand.name = v),
        campoImagen("Logo", d.brand.logo, v => d.brand.logo = v, "logo", "site", false),
        campo("WhatsApp para pedidos", d.brand.whatsapp, v => d.brand.whatsapp = v, { hint: "Solo números, con código de país y sin espacios. Ejemplo: 573132634986", placeholder: "573132634986" }),
        campo("Enlace de Instagram", d.brand.socialLinks.instagram, v => d.brand.socialLinks.instagram = v, { hint: "Copia y pega la dirección de tu perfil de Instagram." }),
        campo("Enlace de Facebook", d.brand.socialLinks.facebook, v => d.brand.socialLinks.facebook = v, { hint: "Copia y pega la dirección de tu página de Facebook." })
    );

    const portada = seccion("portada", "Portada de la página de inicio", "Título y texto principal");
    portada.cuerpo.append(
        campo("Título principal", d.home.hero.title, v => d.home.hero.title = v),
        campo("Texto debajo del título", d.home.hero.description, v => d.home.hero.description = v, { multiline: true, hint: "Opcional. Si lo dejas vacío, se mantiene el texto actual de la página." })
    );

    const destacado = seccion("destacado", "Producto destacado", "La tarjeta grande de la página de inicio");
    const f = d.home.featuredProduct;
    destacado.cuerpo.append(
        campoImagen("Foto del producto", f.image, v => f.image = v, "destacado"),
        campo("Etiqueta (ejemplo: Más pedido)", f.label, v => f.label = v),
        campo("Nombre del producto", f.name, v => f.name = v),
        campo("Precio", f.price, v => f.price = v, { placeholder: "$25.000" }),
        campo("Descripción", f.description, v => f.description = v, { multiline: true })
    );

    const contacto = seccion("contacto", "Horario y contacto", "Lo que se muestra al final de cada página");
    contacto.cuerpo.append(
        campo("Horario", d.contact.hours, v => d.contact.hours = v),
        campo("Dirección", d.contact.address, v => d.contact.address = v),
        campo("Teléfono", d.contact.phone, v => d.contact.phone = v),
        campo("Texto sobre las redes sociales", d.contact.socialText, v => d.contact.socialText = v)
    );
    box.append(negocio.details, portada.details, destacado.details, contacto.details);
}

function dibujarCombos() {
    const d = prepararSite();
    const box = editors.combos; box.replaceChildren();
    box.append(crear("p", { className: "descripcion" }, "La página de inicio muestra todos los combos que añadas aquí."));
    d.home.combos.forEach((combo, i) => {
        const caja = crear("div", { className: "elemento" });
        caja.append(
            crear("p", { className: "elemento-titulo" }, `Combo ${i + 1}`),
            campoImagen("Foto del combo", combo.image, v => combo.image = v, `combo-${i + 1}`, "site", false),
            campo("Categoría (ejemplo: Hamburguesas)", combo.category, v => combo.category = v),
            campo("Nombre del combo", combo.name, v => combo.name = v),
            campo("Descripción", combo.description, v => combo.description = v, { multiline: true }),
            campo("Precio", combo.price, v => combo.price = v, { placeholder: "$18.500" }),
            campo("Etiqueta sobre la foto (opcional)", combo.label, v => combo.label = v, { hint: "Ejemplo: Nuevo, Oferta." }),
            campo("Detalle sobre la foto (opcional)", combo.detail, v => combo.detail = v, { hint: "Ejemplo: Solo fines de semana." })
        );
        const quitar = crear("button", { type: "button", className: "boton-peligro boton-pequeno" }, "Eliminar este combo");
        quitar.addEventListener("click", () => {
            if (!confirm(`¿Eliminar el combo ${i + 1}?`)) return;
            d.home.combos.splice(i, 1); marcarCambio("site"); dibujarCombos();
        });
        caja.append(quitar);
        box.append(caja);
    });
    if (d.home.combos.length < MAX_COMBOS) {
        const agregar = crear("button", { type: "button", className: "boton-secundario" }, "Añadir un combo");
        agregar.addEventListener("click", () => {
            d.home.combos.push({ image: "", category: "", name: "", description: "", price: "" });
            marcarCambio("site"); dibujarCombos();
            enfocarUltimo(editors.combos, ".elemento");
            mostrarEstado(statuses.combos, "Combo añadido al final de la lista. Complétalo y pulsa “Guardar combos”.");
        });
        box.append(agregar);
    }
}

function dibujarSobre() {
    const d = prepararSite();
    const box = editors.sobre; box.replaceChildren();
    const intro = seccion("sobre-intro", "Encabezado de la página", "Lo primero que se lee al entrar");
    intro.cuerpo.append(
        campo("Frase pequeña arriba del título", d.about.intro.subtitle, v => d.about.intro.subtitle = v),
        campo("Título", d.about.intro.title, v => d.about.intro.title = v),
        campo("Texto de presentación", d.about.intro.description, v => d.about.intro.description = v, { multiline: true })
    );
    const historia = seccion("sobre-historia", "Nuestra historia", "Título y párrafos");
    historia.cuerpo.append(campo("Título de la historia", d.about.story.title, v => d.about.story.title = v));
    d.about.story.paragraphs.forEach((texto, i) => {
        const caja = crear("div", { className: "elemento" });
        caja.append(campo(`Párrafo ${i + 1}`, texto, v => d.about.story.paragraphs[i] = v, { multiline: true }));
        const quitar = crear("button", { type: "button", className: "boton-peligro boton-pequeno" }, "Eliminar este párrafo");
        quitar.addEventListener("click", () => {
            if (!confirm(`¿Eliminar el párrafo ${i + 1}?`)) return;
            d.about.story.paragraphs.splice(i, 1); marcarCambio("site"); dibujarSobre();
        });
        caja.append(quitar); historia.cuerpo.append(caja);
    });
    const agregar = crear("button", { type: "button", className: "boton-secundario" }, "Añadir un párrafo");
    agregar.addEventListener("click", () => { d.about.story.paragraphs.push(""); marcarCambio("site"); dibujarSobre(); });
    historia.cuerpo.append(agregar);
    const foto = seccion("sobre-foto", "Foto de la historia", "La foto junto al texto");
    foto.cuerpo.append(campoImagen("Foto", d.about.story.image, v => d.about.story.image = v, "historia", "site", false));
    sectionsOpen.add("sobre-intro"); sectionsOpen.add("sobre-historia");
    intro.details.open = true; historia.details.open = true;
    box.append(intro.details, historia.details, foto.details);
}

function textoVacio(v) { return typeof v !== "string" || v.trim() === ""; }
function urlDe(v, hosts) {
    try { const u = new URL(v); return u.protocol === "https:" && hosts.includes(u.hostname.toLowerCase()); } catch { return false; }
}

// Limpia espacios y devuelve { tab, msg } con un mensaje claro si algo falta. Devuelve null si todo está bien.
function revisarSite() {
    const d = prepararSite();
    const trimAll = obj => { for (const k of Object.keys(obj)) if (typeof obj[k] === "string") obj[k] = obj[k].trim(); };
    trimAll(d.brand); trimAll(d.brand.socialLinks); trimAll(d.home.hero); trimAll(d.home.featuredProduct); trimAll(d.contact);
    trimAll(d.about.intro); trimAll(d.about.story);
    d.home.combos.forEach(trimAll);
    const err = (tab, msg) => ({ tab, msg });

    if (textoVacio(d.brand.name)) return err("inicio", "Escribe el nombre de la pizzería.");
    if (textoVacio(d.brand.logo)) return err("inicio", "Falta el logo. Elige una foto para el logo.");
    const wa = String(d.brand.whatsapp || "").replace(/[\s\-().]/g, "");
    if (!/^\+?[0-9]{8,20}$/.test(wa) && !urlDe(d.brand.whatsapp, ["api.whatsapp.com", "wa.me"])) return err("inicio", "El WhatsApp debe tener solo números, con código de país. Ejemplo: 573132634986.");
    if (/^\+?[0-9]{8,20}$/.test(wa)) d.brand.whatsapp = wa;
    if (!urlDe(d.brand.socialLinks.instagram, ["www.instagram.com", "instagram.com"])) return err("inicio", "El enlace de Instagram es obligatorio y debe empezar por https://www.instagram.com/");
    if (!urlDe(d.brand.socialLinks.facebook, ["www.facebook.com", "facebook.com"])) return err("inicio", "El enlace de Facebook es obligatorio y debe empezar por https://www.facebook.com/");
    if (textoVacio(d.home.hero.title)) return err("inicio", "Escribe el título principal de la portada.");
    for (const [k, nombre] of [["hours", "el horario"], ["address", "la dirección"], ["phone", "el teléfono"], ["socialText", "el texto sobre las redes sociales"]]) {
        if (textoVacio(d.contact[k])) return err("inicio", `Falta ${nombre} en “Horario y contacto”.`);
    }
    for (const [i, c] of d.home.combos.entries()) {
        const faltan = [["image", "la foto"], ["category", "la categoría"], ["name", "el nombre"], ["description", "la descripción"], ["price", "el precio"]].filter(([k]) => textoVacio(c[k]));
        if (faltan.length) return err("combos", `En el combo ${i + 1} falta ${faltan.map(x => x[1]).join(", ")}.`);
    }
    for (const [k, nombre] of [["subtitle", "la frase pequeña"], ["title", "el título"], ["description", "el texto de presentación"]]) {
        if (textoVacio(d.about.intro[k])) return err("sobre", `Falta ${nombre} en el encabezado de “Sobre nosotros”.`);
    }
    if (textoVacio(d.about.story.title)) return err("sobre", "Falta el título de la historia.");
    d.about.story.paragraphs = d.about.story.paragraphs.map(t => String(t).trim()).filter(Boolean);
    if (textoVacio(d.about.story.image)) return err("sobre", "Falta la foto de la historia.");
    return null;
}

/* ---------- Menú ---------- */

function dibujarMenu() {
    const box = editors.menu; box.replaceChildren();
    const pagina = seccion("menu-pagina", "Encabezado de la página del menú", "Título y subtítulo");
    pagina.cuerpo.append(
        campo("Título", menuData.page.title, v => menuData.page.title = v, { tipo: "menu" }),
        campo("Subtítulo", menuData.page.subtitle, v => menuData.page.subtitle = v, { tipo: "menu" }),
        campo("Descripción (opcional)", menuData.page.description, v => menuData.page.description = v, { multiline: true, tipo: "menu" })
    );
    box.append(pagina.details);

    menuData.categories.forEach((category, ci) => {
        if (!Array.isArray(category.products)) category.products = [];
        const section = crear("section", { className: "categoria-admin" });
        const head = crear("div", { className: "categoria-cabecera" });
        head.append(campo("Nombre de la categoría", category.name, v => category.name = v, { tipo: "menu" }));
        const removeCategory = crear("button", { type: "button", className: "boton-peligro boton-pequeno" }, "Eliminar categoría");
        removeCategory.addEventListener("click", () => {
            if (menuData.categories.length <= 1) { mostrarEstado(statuses.menu, "El menú debe conservar al menos una categoría.", "error"); return; }
            if (confirm(`¿Eliminar la categoría “${category.name}” y todos sus productos?`)) {
                menuData.categories.splice(ci, 1); marcarCambio("menu"); dibujarMenu();
            }
        });
        head.append(removeCategory); section.append(head);
        category.products.forEach((product, pi) => {
            const row = crear("div", { className: "elemento" });
            const cols = crear("div", { className: "dos-columnas" });
            cols.append(
                campo("Nombre del producto", product.name, v => product.name = v, { tipo: "menu" }),
                campo("Precio", product.price, v => product.price = v, { placeholder: "$18.500", tipo: "menu" })
            );
            row.append(cols, campo("Descripción", product.description, v => product.description = v, { multiline: true, tipo: "menu" }));
            const remove = crear("button", { type: "button", className: "boton-peligro boton-pequeno" }, "Eliminar producto");
            remove.addEventListener("click", () => {
                if (!confirm(`¿Eliminar “${product.name || "este producto"}”?`)) return;
                category.products.splice(pi, 1); marcarCambio("menu"); dibujarMenu();
            });
            row.append(remove); section.append(row);
        });
        const add = crear("button", { type: "button", className: "boton-secundario boton-pequeno" }, "Añadir producto");
        add.addEventListener("click", () => {
            category.products.push({ name: "", description: "", price: "", image: "" });
            marcarCambio("menu"); dibujarMenu();
            enfocarUltimo(editors.menu.querySelectorAll(".categoria-admin")[ci], ".elemento");
            mostrarEstado(statuses.menu, `Producto añadido al final de “${category.name}”. Complétalo y pulsa “Guardar menú”.`);
        });
        section.append(add); box.append(section);
    });
    const addCategory = crear("button", { type: "button", className: "agregar-categoria boton-secundario" }, "Añadir categoría");
    addCategory.addEventListener("click", () => {
        const used = new Set(menuData.categories.map(category => category.id));
        let id = `categoria-${Date.now()}`;
        while (used.has(id)) id = `categoria-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
        menuData.categories.push({ id, name: "Nueva categoría", products: [] });
        marcarCambio("menu"); dibujarMenu();
        enfocarUltimo(editors.menu, ".categoria-admin");
        mostrarEstado(statuses.menu, "Categoría añadida al final. Ponle nombre, añade productos y pulsa “Guardar menú”.");
    });
    box.append(addCategory);
}

function dibujarFotos() {
    const box = editors.fotos; box.replaceChildren();
    menuData.categories.forEach(category => {
        const section = crear("section", { className: "categoria-admin" });
        section.append(crear("h3", {}, category.name || "Categoría"));
        const grid = crear("div", { className: "rejilla-fotos" });
        (category.products || []).forEach(product => {
            const caja = crear("div", { className: "foto-producto" });
            caja.append(campoImagen(product.name || "Producto sin nombre", product.image, v => product.image = v, product.name || "producto", "menu"));
            grid.append(caja);
        });
        if (!grid.children.length) section.append(crear("p", { className: "descripcion" }, "Esta categoría aún no tiene productos."));
        else section.append(grid);
        box.append(section);
    });
}

function revisarMenu() {
    const d = menuData;
    d.page.title = String(d.page.title || "").trim(); d.page.subtitle = String(d.page.subtitle || "").trim();
    if (!d.page.title || !d.page.subtitle) return "Escribe el título y el subtítulo de la página del menú.";
    for (const category of d.categories) {
        category.name = String(category.name || "").trim();
        if (!category.name) return "Hay una categoría sin nombre.";
        for (const p of category.products) {
            p.name = String(p.name || "").trim(); p.price = String(p.price || "").trim(); p.description = String(p.description || "").trim();
            if (!p.name) return `En la categoría “${category.name}” hay un producto sin nombre.`;
            if (!p.price) return `El producto “${p.name}” no tiene precio.`;
        }
    }
    return null;
}

/* ---------- Pestañas, carga y guardado ---------- */

const drawers = { menu: dibujarMenu, fotos: dibujarFotos, combos: dibujarCombos, sobre: dibujarSobre, inicio: dibujarInicio };
const sourceOf = { menu: "menu", fotos: "menu", combos: "site", sobre: "site", inicio: "site" };

function mostrarPestana(tab) {
    currentTab = tab;
    document.querySelectorAll(".pestana").forEach(b => b.setAttribute("aria-selected", String(b.dataset.tab === tab)));
    document.querySelectorAll(".panel").forEach(p => { p.hidden = p.id !== `panel-${tab}`; });
    const data = sourceOf[tab] === "menu" ? menuData : siteData;
    if (data) drawers[tab]();
}

function redibujarCargados(source) {
    for (const tab of Object.keys(drawers)) {
        if (sourceOf[tab] === source && tab === currentTab) drawers[tab]();
    }
}

async function cargarSite() {
    ["combos", "sobre", "inicio"].forEach(t => mostrarEstado(statuses[t], "Cargando..."));
    try {
        const result = await requestJson("/admin/api/save?file=site");
        siteSha = result.sha; siteData = result.content; siteDirty = false;
        prepararSite();
        ["combos", "sobre", "inicio"].forEach(t => mostrarEstado(statuses[t], ""));
        ["combos", "sobre", "inicio"].forEach(t => { if (t !== currentTab) editors[t].replaceChildren(); });
        redibujarCargados("site");
    } catch (error) { ["combos", "sobre", "inicio"].forEach(t => mostrarEstado(statuses[t], error.message, "error")); }
}

async function cargarMenu() {
    ["menu", "fotos"].forEach(t => mostrarEstado(statuses[t], "Cargando..."));
    try {
        const result = await requestJson("/admin/api/save?file=menu");
        menuSha = result.sha; menuData = result.content; menuDirty = false;
        if (!menuData || !Array.isArray(menuData.categories) || !menuData.page) throw new Error("No se pudo leer el menú.");
        ["menu", "fotos"].forEach(t => mostrarEstado(statuses[t], ""));
        ["menu", "fotos"].forEach(t => { if (t !== currentTab) editors[t].replaceChildren(); });
        redibujarCargados("menu");
    } catch (error) { ["menu", "fotos"].forEach(t => mostrarEstado(statuses[t], error.message, "error")); }
}

async function guardar(file, content, button, status) {
    const expectedSha = file === "site" ? siteSha : menuSha;
    if (!expectedSha) { mostrarEstado(status, "Primero pulsa “Volver a cargar”.", "error"); return; }
    button.disabled = true;
    mostrarEstado(status, "Guardando...");
    try {
        const result = await requestJson("/admin/api/save", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ file, content: JSON.stringify(content, null, 2), expectedSha })
        });
        if (file === "site") { siteSha = result.sha; siteDirty = false; } else { menuSha = result.sha; menuDirty = false; }
        mostrarEstado(status, "¡Listo! Cambios guardados. Se verán en la página en 1 o 2 minutos.", "ok");
    } catch (error) { mostrarEstado(status, error.message, "error"); }
    finally { button.disabled = false; }
}

document.querySelectorAll(".pestana").forEach(b => b.addEventListener("click", () => mostrarPestana(b.dataset.tab)));

document.querySelectorAll("[data-guardar]").forEach(button => button.addEventListener("click", () => {
    const tab = button.dataset.guardar;
    const status = statuses[tab];
    if (sourceOf[tab] === "menu") {
        if (!menuData) return;
        const problema = revisarMenu();
        if (problema) { mostrarEstado(status, problema, "error"); return; }
        guardar("menu", menuData, button, status);
    } else {
        if (!siteData) return;
        const problema = revisarSite();
        if (problema) {
            if (problema.tab !== tab) { mostrarPestana(problema.tab); }
            mostrarEstado(statuses[problema.tab], problema.msg, "error");
            return;
        }
        guardar("site", siteData, button, status);
    }
}));

document.querySelectorAll("[data-recargar]").forEach(button => button.addEventListener("click", () => {
    const source = button.dataset.recargar;
    const dirty = source === "site" ? siteDirty : menuDirty;
    if (dirty && !confirm("Tienes cambios sin guardar. Si recargas, se perderán. ¿Continuar?")) return;
    if (source === "site") cargarSite(); else cargarMenu();
}));

$("cerrarSesion").addEventListener("click", async event => {
    const button = event.currentTarget; button.disabled = true;
    try {
        await requestJson("/admin/logout", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
        siteDirty = false; menuDirty = false;
        window.location.replace("/Admin/login.html");
    } catch (error) { alert(error.message); button.disabled = false; }
});
cargarSite(); cargarMenu();
