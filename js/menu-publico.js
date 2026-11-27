document.addEventListener("DOMContentLoaded", cargarMenuPublico);

async function cargarMenuPublico() {
    const contenedor = document.getElementById("menu-contenido");
    const navegacion = document.getElementById("menu-categorias");
    if (!contenedor || !navegacion) return;

    try {
        const respuesta = await fetch("data/menu.json", { cache: "no-store" });
        if (!respuesta.ok) throw new Error("No se pudo cargar el menú.");
        const menu = await respuesta.json();
        const page = menu.page || {};
        const titulo = document.getElementById("menu-titulo");
        const descripcion = document.getElementById("menu-descripcion");
        if (titulo && page.title) titulo.textContent = page.title;
        if (descripcion && (page.description || page.subtitle)) descripcion.textContent = page.description || page.subtitle;

        navegacion.replaceChildren();
        contenedor.replaceChildren();
        (Array.isArray(menu.categories) ? menu.categories : []).forEach((categoria, index) => {
            const id = typeof categoria.id === "string" && /^[A-Za-z0-9_-]+$/.test(categoria.id)
                ? categoria.id
                : `categoria-${index + 1}`;
            const enlace = document.createElement("a");
            enlace.href = `#${id}`;
            enlace.textContent = categoria.name || `Categoría ${index + 1}`;
            navegacion.append(enlace);

            const seccion = document.createElement("section");
            seccion.className = "categoria";
            seccion.id = id;
            const encabezado = document.createElement("h2");
            encabezado.className = "categoria-titulo";
            encabezado.textContent = categoria.name || "Categoría";
            const grid = document.createElement("div");
            grid.className = "productos-grid";

            (Array.isArray(categoria.products) ? categoria.products : []).forEach(producto => {
                const tarjeta = document.createElement("article");
                tarjeta.className = "producto-card";
                const imagenCont = document.createElement("div");
                imagenCont.className = "producto-imagen";
                if (producto.image) {
                    const img = document.createElement("img");
                    img.src = producto.image.split("/").map(segmento => encodeURIComponent(segmento)).join("/");
                    img.alt = producto.name || "Producto JACK'S";
                    img.loading = "lazy";
                    imagenCont.append(img);
                }
                const contenido = document.createElement("div");
                contenido.className = "producto-contenido";
                const nombre = document.createElement("h3");
                nombre.textContent = producto.name || "Producto";
                const detalle = document.createElement("p");
                detalle.textContent = producto.description || "";
                const precio = document.createElement("span");
                precio.className = "producto-precio";
                precio.textContent = producto.price || "";
                contenido.append(nombre, detalle, precio);
                tarjeta.append(imagenCont, contenido);
                grid.append(tarjeta);
            });
            seccion.append(encabezado, grid);
            contenedor.append(seccion);
        });
    } catch (error) {
        contenedor.textContent = "En este momento no podemos mostrar el menú. Intenta nuevamente más tarde.";
        console.error(error);
    }
}
