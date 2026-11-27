const isRecord = value => value !== null && typeof value === "object" && !Array.isArray(value);
const isString = (value, max = 5000, { nonempty = false } = {}) =>
    typeof value === "string" && value.length <= max && (!nonempty || value.trim().length > 0);
const isLocalImage = value => value === "" || (
    isString(value, 500, { nonempty: true }) &&
    /^assets\/(?:[\p{L}\p{N} _().,'’!-]+\/)*[\p{L}\p{N} _().,'’!-]+\.(?:png|jpe?g|webp|gif)$/iu.test(value) &&
    !value.includes("\\") && !value.split("/").some(part => part === ".." || part === ".") && !value.startsWith("/")
);
const isHttpsUrl = (value, hosts) => {
    if (value === "") return true;
    try {
        const url = new URL(value);
        return url.protocol === "https:" && hosts.includes(url.hostname.toLowerCase());
    } catch { return false; }
};
function hasSafeKeys(value) {
    if (Array.isArray(value)) return value.every(hasSafeKeys);
    if (!isRecord(value)) return true;
    return Object.entries(value).every(([key, child]) =>
        !["__proto__", "prototype", "constructor"].includes(key) && hasSafeKeys(child)
    );
}

export function validSite(data) {
    if (!isRecord(data) || !hasSafeKeys(data)) return false;
    const { brand, home, about, contact } = data;
    if (!isRecord(brand) || !isRecord(brand.socialLinks)) return false;
    if (!isString(brand.name, 120, { nonempty: true }) || !isString(brand.logo, 500, { nonempty: true }) || !isLocalImage(brand.logo)) return false;
    const whatsappValid = isString(brand.whatsapp, 80, { nonempty: true }) &&
        (/^\+?[0-9]{8,20}$/.test(brand.whatsapp) || isHttpsUrl(brand.whatsapp, ["api.whatsapp.com", "wa.me"]));
    if (!whatsappValid || !isHttpsUrl(brand.socialLinks.instagram, ["www.instagram.com", "instagram.com"]) ||
        !isHttpsUrl(brand.socialLinks.facebook, ["www.facebook.com", "facebook.com"])) return false;

    if (!isRecord(home) || !isRecord(home.hero) || !Array.isArray(home.stats) ||
        !isRecord(home.featuredProduct) || !Array.isArray(home.combos) || !isRecord(home.story)) return false;
    const hero = home.hero;
    if (!Array.isArray(hero.eyebrow) || hero.eyebrow.length > 20 ||
        !hero.eyebrow.every(v => isString(v, 120)) ||
        !isString(hero.title, 300, { nonempty: true }) || !isString(hero.description, 2000) || !isLocalImage(hero.image)) return false;
    if (home.stats.length > 30 || !home.stats.every(item => isRecord(item) &&
        isString(item.value, 80, { nonempty: true }) && isString(item.label, 160, { nonempty: true }))) return false;

    const featured = home.featuredProduct;
    for (const key of ["name", "label", "price", "description"]) {
        if (featured[key] !== undefined && !isString(featured[key], key === "description" ? 2000 : 300)) return false;
    }
    if (featured.image !== undefined && !isLocalImage(featured.image)) return false;

    if (home.combos.length > 100 || !home.combos.every(item => isRecord(item) &&
        ["category", "name", "description", "price"].every(key => isString(item[key], key === "description" ? 2000 : 300, { nonempty: true })) &&
        isLocalImage(item.image) &&
        ["label", "detail"].every(key => item[key] === undefined || isString(item[key], 300)))) return false;
    if (!isString(home.story.title, 300) || !isString(home.story.description, 3000) || !isLocalImage(home.story.image)) return false;

    if (!isRecord(about) || !isRecord(about.intro) || !isRecord(about.story)) return false;
    if (!["subtitle", "title", "description"].every(key => isString(about.intro[key], key === "description" ? 2000 : 300, { nonempty: true }))) return false;
    if (!isString(about.story.title, 300, { nonempty: true }) || !Array.isArray(about.story.paragraphs) ||
        about.story.paragraphs.length > 50 || !about.story.paragraphs.every(v => isString(v, 5000, { nonempty: true })) ||
        !isLocalImage(about.story.image)) return false;
    if (!isString(about.mission, 3000) || !isString(about.vision, 3000) ||
        !Array.isArray(about.values) || about.values.length > 50 || !about.values.every(v => isString(v, 500))) return false;

    if (!isRecord(contact) || !["title", "subtitle", "description", "address", "phone", "hours", "mapEmbedUrl", "socialText", "formEmbedUrl"]
        .every(key => isString(contact[key], key === "description" ? 2000 : 1000, { nonempty: true }))) return false;
    if (!isHttpsUrl(contact.mapEmbedUrl, ["www.google.com", "maps.google.com"]) ||
        !contact.mapEmbedUrl.includes("/maps") ||
        !isHttpsUrl(contact.formEmbedUrl, ["docs.google.com"]) ||
        !contact.formEmbedUrl.includes("/forms/")) return false;
    return true;
}

export function validMenu(data) {
    if (!isRecord(data) || !hasSafeKeys(data) || !isRecord(data.page) || !Array.isArray(data.categories)) return false;
    if (!isString(data.page.title, 1000, { nonempty: true }) || !isString(data.page.subtitle, 1000, { nonempty: true }) || !isString(data.page.description, 1000)) return false;
    if (data.categories.length === 0 || data.categories.length > 50) return false;
    const ids = new Set();
    let productCount = 0;
    for (const category of data.categories) {
        if (!isRecord(category) || !isString(category.id, 80, { nonempty: true }) ||
            !/^[A-Za-z0-9_-]+$/.test(category.id) || ids.has(category.id.toLowerCase()) ||
            !isString(category.name, 120, { nonempty: true }) || !Array.isArray(category.products)) return false;
        ids.add(category.id.toLowerCase());
        productCount += category.products.length;
        if (productCount > 500) return false;
        for (const product of category.products) {
            if (!isRecord(product) || !isString(product.name, 120, { nonempty: true }) ||
                !isString(product.description, 1000) || !isString(product.price, 60, { nonempty: true }) ||
                !isLocalImage(product.image)) return false;
        }
    }
    return true;
}
