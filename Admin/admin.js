const siteEditor = document.getElementById("editorSite");
const menuEditor = document.getElementById("editorMenu");
const statusSite = document.getElementById("estadoSite");
const statusMenu = document.getElementById("estadoMenu");
let menuData = null;
let siteSha = null;
let menuSha = null;

async function requestJson(url, options = {}) {
    const response = await fetch(url, { credentials: "same-origin", cache: "no-store", ...options });
    const data = await response.json().catch(() => ({}));
    if (response.status === 401) { window.location.replace("/Admin/login.html"); throw new Error("La sesión expiró. Inicia sesión nuevamente."); }
    if (!response.ok) throw new Error(data.error || "No se pudo completar la solicitud.");
    return data;
}

async function cargarSite() {
    statusSite.textContent = "Cargando...";
    try {
        const result = await requestJson("/admin/api/save?file=site");
        siteSha = result.sha;
        siteEditor.value = JSON.stringify(result.content, null, 2);
        statusSite.textContent = "Información cargada desde GitHub.";
    } catch (error) { statusSite.textContent = error.message; }
}

async function cargarMenu() {
    statusMenu.textContent = "Cargando...";
    try {
        const result = await requestJson("/admin/api/save?file=menu");
        menuSha = result.sha;
        menuData = result.content;
        if (!menuData || !Array.isArray(menuData.categories) || !menuData.page) throw new Error("La estructura de menu.json no es válida.");
        dibujarEditorMenu();
        statusMenu.textContent = "Menú cargado desde GitHub.";
    } catch (error) { statusMenu.textContent = error.message; }
}

function crear(tag, props = {}, text = "") {
    const node = document.createElement(tag);
    Object.entries(props).forEach(([key, value]) => { if (key === "className") node.className = value; else node.setAttribute(key, value); });
    if (text !== "") node.textContent = text;
    return node;
}
function field(label, value, onInput, multiline = false, className = "") {
    const wrap = crear("label", { className });
    wrap.append(crear("span", {}, label));
    const input = crear(multiline ? "textarea" : "input", multiline ? {} : { type: "text" });
    input.value = value || "";
    input.addEventListener("input", () => onInput(input.value));
    wrap.append(input);
    return wrap;
}

function dibujarEditorMenu() {
    menuEditor.replaceChildren();
    menuEditor.append(field("Título de la página", menuData.page.title, v => menuData.page.title = v));
    menuEditor.append(field("Subtítulo", menuData.page.subtitle, v => menuData.page.subtitle = v));
    menuEditor.append(field("Descripción", menuData.page.description, v => menuData.page.description = v, true));

    menuData.categories.forEach((category, ci) => {
        if (!Array.isArray(category.products)) category.products = [];
        const section = crear("section", { className: "categoria-admin" });
        const head = crear("div", { className: "categoria-cabecera" });
        head.append(field("Nombre de categoría", category.name, v => category.name = v));
        const removeCategory = crear("button", { type: "button", className: "boton-peligro boton-pequeno" }, "Eliminar categoría");
        removeCategory.addEventListener("click", () => {
            if (menuData.categories.length <= 1) {
                statusMenu.textContent = "El menú debe conservar al menos una categoría.";
                return;
            }
            if (confirm(`¿Eliminar la categoría “${category.name}” y todos sus productos?`)) {
                menuData.categories.splice(ci, 1);
                dibujarEditorMenu();
            }
        });
        head.append(removeCategory); section.append(head);
        category.products.forEach((product, pi) => {
            const row = crear("div", { className: "producto-admin" });
            row.append(field("Nombre del producto", product.name, v => product.name = v));
            row.append(field("Precio (texto visible)", product.price, v => product.price = v));
            row.append(field("Descripción", product.description, v => product.description = v, true, "ancho"));
            row.append(field("Ruta de imagen", product.image, v => product.image = v, false, "ancho"));
            const remove = crear("button", { type: "button", className: "boton-peligro boton-pequeno" }, "Eliminar producto");
            remove.addEventListener("click", () => { category.products.splice(pi, 1); dibujarEditorMenu(); });
            row.append(remove); section.append(row);
        });
        const add = crear("button", { type: "button", className: "boton-secundario boton-pequeno" }, "Añadir producto");
        add.addEventListener("click", () => { category.products.push({ name: "", description: "", price: "", image: "" }); dibujarEditorMenu(); });
        section.append(add); menuEditor.append(section);
    });
    const addCategory = crear("button", { type: "button", className: "agregar-categoria" }, "Añadir categoría");
    addCategory.addEventListener("click", () => {
        const used = new Set(menuData.categories.map(category => category.id));
        let id = `categoria-${Date.now()}`;
        while (used.has(id)) id = `categoria-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
        menuData.categories.push({ id, name: "Nueva categoría", products: [] });
        dibujarEditorMenu();
    });
    menuEditor.append(addCategory);
}

async function guardar(file, content, button, status) {
    const expectedSha = file === "site" ? siteSha : menuSha;
    if (!expectedSha) { status.textContent = "Primero recarga el archivo para obtener su versión actual."; return; }
    button.disabled = true;
    status.textContent = "Validando y guardando en GitHub...";
    try {
        const result = await requestJson("/admin/api/save", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ file, content: JSON.stringify(content, null, 2), expectedSha })
        });
        if (file === "site") siteSha = result.sha;
        else menuSha = result.sha;
        status.textContent = result.message || "GitHub confirmó el guardado.";
    } catch (error) { status.textContent = error.message; }
    finally { button.disabled = false; }
}

document.getElementById("guardarSite").addEventListener("click", () => {
    let data; try { data = JSON.parse(siteEditor.value); } catch (e) { statusSite.textContent = `JSON inválido: ${e.message}`; return; }
    guardar("site", data, document.getElementById("guardarSite"), statusSite);
});
document.getElementById("guardarMenu").addEventListener("click", () => guardar("menu", menuData, document.getElementById("guardarMenu"), statusMenu));
document.getElementById("recargarSite").addEventListener("click", cargarSite);
document.getElementById("recargarMenu").addEventListener("click", cargarMenu);
document.getElementById("cerrarSesion").addEventListener("click", async event => {
    const button = event.currentTarget; button.disabled = true;
    try { await requestJson("/admin/logout", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }); window.location.replace("/Admin/login.html"); }
    catch (error) { alert(error.message); button.disabled = false; }
});
cargarSite(); cargarMenu();
