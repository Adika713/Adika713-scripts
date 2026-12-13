// adika713_newspaper (server): "The Daily Prophet" — a player-written
// newspaper. Articles are persisted to data/articles.json; each article can
// embed a snapshot of the author's own adika713_camera "moving photo" (burst
// frames, cycled like a GIF by readers). Publishing is gated to journalists
// (academy-menu occupation / hmp-jobs employment, feature-detected) and is
// broadcast to every online player.
//
// Standalone resource; adika713_camera is an optional interconnection (a
// photo-less article still publishes). Player-facing text Hungarian; code/API
// English.

const fs = require("fs");
const path = require("path");

const RESOURCE = "adika713_newspaper";
const HERE = typeof __dirname === "string" ? __dirname : "resources/adika713_newspaper/server";
const RES_ROOT = path.join(HERE, "..", "..");
const DATA_DIR = path.join(HERE, "..", "data");
const ARTICLES_FILE = path.join(DATA_DIR, "articles.json");
const OCCUPATIONS_FILE = path.join(RES_ROOT, "academy-menu", "data", "occupations.json");

const CONFIG = {
    allowWriteForAll: false,       // set true only for testing/demo servers
    writeRoles: ["journalist", "újságíró", "daily prophet journalist"],
    journalistJobId: "daily_prophet",   // hmp-jobs job id that may write
    maxArticles: 100,              // oldest dropped beyond this
    maxTitleChars: 120,
    maxBodyChars: 4000,
    openPayloadArticles: 12,       // newest articles (with photo frames) per open
};

const TAG = "[adika713_newspaper]";
function logErr(msg, e) { console.log(TAG + " " + msg + (e ? ": " + (e && e.message || e) : "")); }
function say(p, text) {
    if (!p) return;
    try { p.emit("academy:chat:local", TAG + " " + text); }
    catch (_) { try { p.sendChat(TAG + " " + text); } catch (_) {} }
}
function sayAll(text) {
    for (const p of allPlayers()) say(p, text);
}
function send(player, event, data) {
    try { player.emit(event, JSON.stringify(data || {})); } catch (_) {}
}
function parsePayload(raw) {
    if (raw && typeof raw === "object") return raw;
    try { return JSON.parse(String(raw || "{}")) || {}; } catch (_) { return {}; }
}
function allPlayers() { try { return PlayerManager.getAll() || []; } catch (_) { return []; } }
function playerById(id) {
    const want = String(id);
    return allPlayers().find(p => String(p.id) === want) || null;
}
function resolvePlayer(playerRef) {
    if (playerRef && typeof playerRef === "object") return playerRef;
    return playerById(playerRef);
}
function accountOf(player) { return String((player && player.nickname) || "").trim().toLowerCase(); }

// ---------------------------------------------------------------------------
// Storage: data/articles.json — Article[]
// Article = { articleId, title, body, authorId, authorName, photoId|null,
//             frames: [dataURI], createdAt }
// ---------------------------------------------------------------------------
function readArticles() {
    try {
        const v = JSON.parse(fs.readFileSync(ARTICLES_FILE, "utf8"));
        return Array.isArray(v) ? v : [];
    } catch (_) { return []; }
}
function writeArticles(list) {
    try {
        fs.mkdirSync(DATA_DIR, { recursive: true });
        fs.writeFileSync(ARTICLES_FILE + ".tmp", JSON.stringify(list));
        fs.renameSync(ARTICLES_FILE + ".tmp", ARTICLES_FILE);
    } catch (e) { logErr("articles write failed", e); }
}
let articleCounter = 0;
function newArticleId() {
    articleCounter++;
    return "article-" + Date.now().toString(36) + "-" + articleCounter;
}
function cleanText(v, max) {
    return String(v || "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max);
}
function articleView(a, opts) {
    const view = {
        articleId: a.articleId,
        title: a.title,
        body: a.body,
        authorId: a.authorId,
        authorName: a.authorName,
        photoId: a.photoId || null,
        frameCount: Array.isArray(a.frames) ? a.frames.length : 0,
        createdAt: a.createdAt,
    };
    // Readers animate the burst: include frames unless explicitly metadata-only.
    if (!opts || !opts.metadataOnly) view.frames = Array.isArray(a.frames) ? [...a.frames] : [];
    return view;
}
function ListArticles(limit, opts) {
    const cap = Number.isFinite(Number(limit)) && Number(limit) > 0 ? Math.round(Number(limit)) : CONFIG.openPayloadArticles;
    const list = readArticles();
    return list.slice(-cap).reverse().map(a => articleView(a, opts)); // newest first
}
function GetArticle(articleId) {
    const a = readArticles().find(x => String(x.articleId) === String(articleId)) || null;
    return a ? articleView(a) : null;
}
function DeleteArticle(articleId) {
    const list = readArticles();
    const next = list.filter(x => String(x.articleId) !== String(articleId));
    if (next.length === list.length) return false;
    writeArticles(next);
    broadcastArticles();
    return true;
}

// ---------------------------------------------------------------------------
// Writer gate: journalist occupation (academy-menu) or hmp-jobs employment.
// ---------------------------------------------------------------------------
async function CanWrite(playerRef) {
    const player = resolvePlayer(playerRef);
    if (!player) return false;
    if (CONFIG.allowWriteForAll) return true;
    // 1) Occupation: academy-menu stores roles keyed by lowercase nickname
    //    ("Daily Prophet Journalist" is a stock occupation value there).
    try {
        const occ = JSON.parse(fs.readFileSync(OCCUPATIONS_FILE, "utf8")) || {};
        const mine = String(occ[accountOf(player)] || "").toLowerCase();
        if (mine && CONFIG.writeRoles.some(r => mine.includes(String(r).toLowerCase()))) return true;
    } catch (_) {}
    // 2) hmp-jobs: an active employment under the configured journalist job.
    try {
        const jobs = Imports.get("hmp-jobs");
        if (jobs && jobs.employment && typeof jobs.employment.get === "function") {
            const emp = await jobs.employment.get(player, CONFIG.journalistJobId);
            if (emp && emp.status === "employed" && emp.active !== false) return true;
        }
    } catch (_) {}
    return false;
}

// ---------------------------------------------------------------------------
// adika713_camera interconnection (feature-detected, snapshot semantics):
// the article embeds a COPY of the chosen photo's frames at publish time, so
// it keeps its moving photo even if the author later deletes it from the
// gallery.
// ---------------------------------------------------------------------------
function cameraApi() {
    try { return Imports.get("adika713_camera"); } catch (_) { return null; }
}
function authorPhotos(playerId) {
    try {
        const cam = cameraApi();
        if (cam && typeof cam.GetGallery === "function") return cam.GetGallery(playerId) || [];
    } catch (e) { logErr("camera GetGallery failed", e); }
    return [];
}
function photoFrames(playerId, photoId) {
    try {
        const cam = cameraApi();
        if (cam && typeof cam.GetPhoto === "function") {
            const photo = cam.GetPhoto(playerId, photoId);
            if (photo && Array.isArray(photo.frames)) return photo.frames;
        }
    } catch (e) { logErr("camera GetPhoto failed", e); }
    return [];
}

// ---------------------------------------------------------------------------
// Publishing
// ---------------------------------------------------------------------------
async function PublishArticle(playerRef, def) {
    const player = resolvePlayer(playerRef);
    if (!player || !def || typeof def !== "object") return null;
    if (!(await CanWrite(player))) {
        say(player, "Csak újságírók írhatnak a Daily Prophetbe. (Szerepkör: /setrole <név> Újságíró, vagy a 'daily_prophet' hmp-jobs állás.)");
        return null;
    }
    const title = cleanText(def.title, CONFIG.maxTitleChars);
    const body = cleanText(def.body, CONFIG.maxBodyChars);
    if (!title || !body) {
        say(player, "A cikkhez cím és szöveg is kell.");
        return null;
    }
    let frames = [], photoId = null;
    if (def.photoId) {
        frames = photoFrames(player.id, def.photoId);
        if (frames.length) photoId = String(def.photoId);
        else logErr("article photo snapshot empty for " + def.photoId + " (camera missing or photo not owned)");
    }
    const article = {
        articleId: newArticleId(),
        title, body,
        authorId: Number(player.id),
        authorName: player.nickname || String(player.id),
        photoId,
        frames,
        createdAt: Date.now(),
    };
    const list = readArticles();
    list.push(article);
    while (list.length > CONFIG.maxArticles) list.shift();
    writeArticles(list);
    sayAll("Megjelent a Daily Prophet új száma: \"" + title + "\" — " + article.authorName +
        ". Olvasás: /newspaper");
    broadcastArticles();
    return articleView(article);
}

function broadcastArticles() {
    const payload = { articles: ListArticles(CONFIG.openPayloadArticles) };
    for (const p of allPlayers()) send(p, "adika713_newspaper:articles", payload);
}
async function sendOpen(player, mode) {
    if (!player) return;
    send(player, "adika713_newspaper:open", {
        mode: mode || "read",
        selfId: Number(player.id),
        canWrite: await CanWrite(player),
        articles: ListArticles(CONFIG.openPayloadArticles),
        myPhotos: authorPhotos(player.id),   // gallery metadata + preview thumbnails
    });
}

// ---------------------------------------------------------------------------
// Client events
// ---------------------------------------------------------------------------
function onClientAction(action, handler) {
    try {
        Events.onClient("adika713_newspaper:client:" + action, (player, raw) => {
            Promise.resolve()
                .then(() => handler(player, parsePayload(raw)))
                .catch(e => logErr("client action " + action + " failed", e));
        });
    } catch (e) { logErr("register client action " + action + " failed", e); }
}
onClientAction("open", async (player, d) => { await sendOpen(player, d.mode || "read"); });
onClientAction("publish", async (player, d) => {
    const saved = await PublishArticle(player, d);
    send(player, "adika713_newspaper:published", { article: saved });
    if (saved) await sendOpen(player, "write");
});

// ---------------------------------------------------------------------------
// Commands: /newspaper [write]
// ---------------------------------------------------------------------------
Events.on("chatCommand", (player, message, command) => {
    const cmd = String(command || "").toLowerCase();
    if (cmd !== "newspaper") return;
    const args = String(message || "").trim().split(/\s+/).filter(Boolean);
    if (args.length && args[0].replace(/^\//, "").toLowerCase().startsWith("newspaper")) args.shift();
    const sub = String(args[0] || "").toLowerCase();
    const mode = sub === "write" ? "write" : "read";
    try {
        send(player, "adika713_newspaper:toggle", { mode });
        sendOpen(player, mode).catch(e => logErr("sendOpen failed", e));
    } catch (e) {
        say(player, "Hiba: " + (e && e.message || e));
    }
});

// ---------------------------------------------------------------------------
// Exports
// ---------------------------------------------------------------------------
const api = {
    PublishArticle, ListArticles, GetArticle, DeleteArticle, CanWrite,
    publishArticle: PublishArticle, listArticles: ListArticles,
    getArticle: GetArticle, deleteArticle: DeleteArticle, canWrite: CanWrite,
};
try { for (const [name, value] of Object.entries(api)) Exports.register(name, value); }
catch (e) { logErr("export registration failed", e); }

console.log(TAG + " ready (" + readArticles().length + " article(s), camera: " + (cameraApi() ? "linked" : "not found (photo-less articles only)") + ").");
