// adika713_camera (server): persistent per-player photo galleries.
// Photos are "moving photos": a burst of top-down MapCapture frames taken
// client-side (see client/main.js + docs/DESIGN_camera.md). Frames arrive as
// PNG data URIs and are stored in data/photos.json (atomic writes).
//
// Standalone resource. Other resources (e.g. adika713_newspaper) consume this
// through the Framework exports or the adika713_camera:server:getGallery
// server-local event. Player-facing text is Hungarian; code/API English.

const fs = require("fs");
const path = require("path");

const RESOURCE = "adika713_camera";
const HERE = typeof __dirname === "string" ? __dirname : "resources/adika713_camera/server";
const DATA_DIR = path.join(HERE, "..", "data");
const PHOTOS_FILE = path.join(DATA_DIR, "photos.json");

const CONFIG = {
    maxPhotosPerPlayer: 24,        // oldest photos are dropped beyond this
    maxFramesPerPhoto: 4,          // burst frames accepted per photo
    maxFrameChars: 1500000,        // ~1.1 MB binary per frame (data URI chars)
    maxTitleChars: 80,
};

const TAG = "[adika713_camera]";
function logErr(msg, e) { console.log(TAG + " " + msg + (e ? ": " + (e && e.message || e) : "")); }
function say(p, text) {
    if (!p) return;
    try { p.emit("academy:chat:local", TAG + " " + text); }
    catch (_) { try { p.sendChat(TAG + " " + text); } catch (_) {} }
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
function resolveId(playerRef) {
    if (playerRef && typeof playerRef === "object") return Number(playerRef.id);
    return Number(playerRef);
}

// ---------------------------------------------------------------------------
// Storage (data/photos.json: { "<playerId>": Photo[] })
// Photo = { photoId, ownerId, frames: [dataURI], takenAt, x, y, z, yaw, extent }
// ---------------------------------------------------------------------------
function readStore() {
    try { return JSON.parse(fs.readFileSync(PHOTOS_FILE, "utf8")) || {}; }
    catch (_) { return {}; }
}
function writeStore(store) {
    try {
        fs.mkdirSync(DATA_DIR, { recursive: true });
        fs.writeFileSync(PHOTOS_FILE + ".tmp", JSON.stringify(store));
        fs.renameSync(PHOTOS_FILE + ".tmp", PHOTOS_FILE);
    } catch (e) { logErr("photo store write failed", e); }
}
let photoCounter = 0;
function newPhotoId() {
    photoCounter++;
    return "photo-" + Date.now().toString(36) + "-" + photoCounter;
}
function cleanFrames(frames) {
    if (!Array.isArray(frames)) return [];
    const out = [];
    for (const f of frames) {
        if (out.length >= CONFIG.maxFramesPerPhoto) break;
        const s = String(f || "");
        if (s.startsWith("data:image/png") && s.length <= CONFIG.maxFrameChars) out.push(s);
    }
    return out;
}
function numOr(v, d) { const n = Number(v); return Number.isFinite(n) ? n : d; }

function SavePhoto(playerRef, frames, meta) {
    const ownerId = resolveId(playerRef);
    if (!Number.isFinite(ownerId)) return null;
    const clean = cleanFrames(frames);
    if (!clean.length) return null;
    const m = meta && typeof meta === "object" ? meta : {};
    const photo = {
        photoId: newPhotoId(),
        ownerId,
        frames: clean,
        takenAt: Date.now(),
        x: numOr(m.x, 0), y: numOr(m.y, 0), z: numOr(m.z, 0),
        yaw: numOr(m.yaw, 0),
        extent: numOr(m.extent, 2500),
    };
    const store = readStore();
    const key = String(ownerId);
    const list = Array.isArray(store[key]) ? store[key] : [];
    list.push(photo);
    while (list.length > CONFIG.maxPhotosPerPlayer) list.shift(); // drop oldest
    store[key] = list;
    writeStore(store);
    return photoView(photo, { includeFrames: true });
}

function photoView(photo, opts) {
    const includeFrames = !!(opts && opts.includeFrames);
    const view = {
        photoId: photo.photoId,
        ownerId: photo.ownerId,
        takenAt: photo.takenAt,
        x: photo.x, y: photo.y, z: photo.z, yaw: photo.yaw, extent: photo.extent,
        frameCount: photo.frames.length,
        preview: photo.frames[0] || null,   // first frame, handy as a thumbnail
    };
    if (includeFrames) view.frames = [...photo.frames];
    return view;
}
function GetGallery(playerRef, opts) {
    const ownerId = resolveId(playerRef);
    if (!Number.isFinite(ownerId)) return [];
    const store = readStore();
    const list = Array.isArray(store[String(ownerId)]) ? store[String(ownerId)] : [];
    // Newest first for display.
    return [...list].reverse().map(p => photoView(p, opts));
}
function GetPhoto(playerRef, photoId) {
    const ownerId = resolveId(playerRef);
    if (!Number.isFinite(ownerId)) return null;
    const store = readStore();
    const list = Array.isArray(store[String(ownerId)]) ? store[String(ownerId)] : [];
    const photo = list.find(p => String(p.photoId) === String(photoId)) || null;
    return photo ? photoView(photo, { includeFrames: true }) : null;
}
function DeletePhoto(playerRef, photoId) {
    const ownerId = resolveId(playerRef);
    if (!Number.isFinite(ownerId)) return false;
    const store = readStore();
    const key = String(ownerId);
    const list = Array.isArray(store[key]) ? store[key] : [];
    const next = list.filter(p => String(p.photoId) !== String(photoId));
    if (next.length === list.length) return false;
    store[key] = next;
    writeStore(store);
    return true;
}

// Spec-named alias: adika713_camera:server:getGallery as a server-local event.
// Payload { playerId, replyEvent?, includeFrames? } → replyEvent (default
// "adika713_camera:server:getGallery:result") with { playerId, photos }.
try {
    Events.on("adika713_camera:server:getGallery", (raw) => {
        try {
            const d = parsePayload(raw);
            const photos = GetGallery(d.playerId, { includeFrames: !!d.includeFrames });
            Events.emit(String(d.replyEvent || "adika713_camera:server:getGallery:result"),
                JSON.stringify({ playerId: d.playerId, photos }));
        } catch (e) { logErr("server:getGallery failed", e); }
    });
} catch (e) { logErr("server:getGallery listener failed", e); }

// ---------------------------------------------------------------------------
// Client events
// ---------------------------------------------------------------------------
function sendGallery(player) {
    send(player, "adika713_camera:gallery", { photos: GetGallery(player.id) });
}
function onClientAction(action, handler) {
    try {
        Events.onClient("adika713_camera:client:" + action, (player, raw) => {
            try { handler(player, parsePayload(raw)); } catch (e) { logErr("client action " + action + " failed", e); }
        });
    } catch (e) { logErr("register client action " + action + " failed", e); }
}
onClientAction("savePhoto", (player, d) => {
    const saved = SavePhoto(player.id, d.frames, d);
    if (saved) {
        send(player, "adika713_camera:saved", { photoId: saved.photoId, count: saved.frameCount });
        sendGallery(player);
    } else {
        send(player, "adika713_camera:saveFailed", {});
        say(player, "A fotó mentése nem sikerült (túl nagy vagy érvénytelen képkockák).");
    }
});
onClientAction("getGallery", (player) => sendGallery(player));
onClientAction("getPhoto", (player, d) => {
    const photo = GetPhoto(player.id, d.photoId);
    send(player, "adika713_camera:photo", { photo });
});
onClientAction("deletePhoto", (player, d) => {
    if (DeletePhoto(player.id, d.photoId)) {
        send(player, "adika713_camera:deleted", { photoId: String(d.photoId || "") });
        sendGallery(player);
    }
});

// ---------------------------------------------------------------------------
// Commands: /camera [gallery|list]
// ---------------------------------------------------------------------------
Events.on("chatCommand", (player, message, command) => {
    const cmd = String(command || "").toLowerCase();
    if (cmd !== "camera") return;
    const args = String(message || "").trim().split(/\s+/).filter(Boolean);
    if (args.length && args[0].replace(/^\//, "").toLowerCase().startsWith("camera")) args.shift();
    const sub = String(args[0] || "").toLowerCase();
    try {
        if (sub === "gallery") {
            send(player, "adika713_camera:galleryOpen", {});
            sendGallery(player);
            return;
        }
        if (sub === "list") {
            const photos = GetGallery(player.id);
            if (!photos.length) { say(player, "Még nincs egy fotód sem. Nyiss ki a kamerát: /camera"); return; }
            say(player, "Fotóid (" + photos.length + "): " + photos.map(p => p.photoId).join(", "));
            return;
        }
        if (sub === "") {
            send(player, "adika713_camera:toggle", {});
            return;
        }
        say(player, "Használat: /camera [gallery|list]");
    } catch (e) {
        say(player, "Hiba: " + (e && e.message || e));
    }
});

// ---------------------------------------------------------------------------
// Exports
// ---------------------------------------------------------------------------
const api = {
    GetGallery, GetPhoto, DeletePhoto, SavePhoto,
    getGallery: GetGallery, getPhoto: GetPhoto, deletePhoto: DeletePhoto, savePhoto: SavePhoto,
};
try { for (const [name, value] of Object.entries(api)) Exports.register(name, value); }
catch (e) { logErr("export registration failed", e); }

console.log(TAG + " ready (" + Object.keys(readStore()).reduce((n, k) => n + ((readStore()[k] || []).length), 0) + " stored photo(s)).");
