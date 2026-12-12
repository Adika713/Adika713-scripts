// adika713_waypoints (server): quest waypoint registry + hmp-blips map sync + client 3D sync.
//
// Standalone resource. Other resources consume this through the Framework exports:
//   const Waypoints = Imports.get("adika713_waypoints");
//   Waypoints.CreateWaypoint({ questId, id, type, position, label, audience, ... });
// See docs/API.md (this folder) for the full API reference.
//
// Player-facing text is Hungarian; code and API are English.

const RESOURCE = "adika713_waypoints";
const DEFAULT_ICON = "UI_T_MiniMap_Waypoint";
const DEFAULT_COLOR = [1, 0.78, 0.3];
// Trigger radii in cm (area circle on the map uses this, converted to metres):
// checkpoint 1 m, object_placement 0.8 m, area 5 m zone.
const TYPE_RADIUS = { checkpoint: 100, object_placement: 80, area: 500 };
// Default 3D cylinder heights in cm: 1.5 m / 1.2 m / 1 m standard RPG sizes.
// Override per waypoint with the `height` definition field.
const TYPE_HEIGHT = { checkpoint: 150, object_placement: 120, area: 100 };
// Default 3D cylinder radii in cm; override with `shapeRadius`. For areas the
// visual disc follows the trigger radius instead.
const TYPE_SHAPE_RADIUS = { checkpoint: 100, object_placement: 80 };
const MAX_LABEL = 120;

const CONFIG = {
    // Skeleton convenience: allow anyone to run /questwp test. Set false and
    // gate by your own staff check before using this on a public server.
    allowTestCommandForAll: true,
};

// ---------------------------------------------------------------------------
// hmp-blips access (degrades gracefully: shapes still sync without map icons)
// ---------------------------------------------------------------------------
let blips = null;
try { blips = Imports.get("hmp-blips"); } catch (error) { console.error("[adika713_waypoints] hmp-blips unavailable:", error && error.message); }
function markers() { return blips && blips.markers ? blips.markers : null; }

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
const quests = new Map();       // questId -> Map<id, waypoint>
const onlinePlayers = new Map(); // player.id -> player object

function registerPlayer(player) { if (player && player.id !== undefined) onlinePlayers.set(player.id, player); }
try { Events.on("playerConnect", (player) => registerPlayer(player)); } catch (_) {}
try {
    Events.on("playerDisconnect", (player) => {
        if (!player) return;
        onlinePlayers.delete(player.id);
        // Drop this player's blip registrations (they would linger invisibly);
        // registry entries stay so a quest can resume/re-sync later.
        const m = markers();
        if (!m) return;
        for (const quest of quests.values()) for (const wp of quest.values()) {
            if (!wp.audienceAll && wp.audienceIds.includes(player.id)) {
                try { m.remove(blipId(wp), RESOURCE); } catch (_) {}
                try { m.remove(blipId(wp) + ":area", RESOURCE); } catch (_) {}
            }
        }
    });
} catch (_) {}

// ---------------------------------------------------------------------------
// Validation / normalisation
// ---------------------------------------------------------------------------
function bad(message) { throw new TypeError("[adika713_waypoints] " + message); }

function sanitizeId(value, label, max) {
    const s = String(value === undefined || value === null ? "" : value).trim().toLowerCase().replace(/[^a-z0-9_.:-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, max || 64);
    if (!s) bad(label + " must be a non-empty id");
    return s;
}
function validPosition(p) {
    if (!p || typeof p !== "object") bad("position {x,y,z} is required");
    const x = Number(p.x), y = Number(p.y), z = Number(p.z);
    if (![x, y, z].every(Number.isFinite)) bad("position must contain finite x, y and z");
    return { x, y, z };
}
function normColor(c) {
    // Accepts "#RRGGBB" hex, [r,g,b] floats 0..1 (values > 1 read as 0..255),
    // or { r, g, b }. Anything else falls back to the default gold.
    if (typeof c === "string") {
        const m = /^#?([0-9a-f]{6})$/i.exec(c.trim());
        if (m) {
            const n = parseInt(m[1], 16);
            return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
        }
        return DEFAULT_COLOR.slice();
    }
    let rgb = null;
    if (Array.isArray(c)) rgb = [Number(c[0]), Number(c[1]), Number(c[2])];
    else if (c && typeof c === "object") rgb = [Number(c.r), Number(c.g), Number(c.b)];
    if (!rgb || !rgb.every(Number.isFinite)) return DEFAULT_COLOR.slice();
    return rgb.map(v => { const f = v > 1 ? v / 255 : v; return Math.min(1, Math.max(0, f)); });
}
function normHeight(v, type) {
    const h = Number(v);
    if (!Number.isFinite(h) || h <= 0) return TYPE_HEIGHT[type] || TYPE_HEIGHT.checkpoint;
    return Math.min(3000, Math.max(10, h));
}
function normShapeRadius(v, type, radius) {
    const r = Number(v);
    if (Number.isFinite(r) && r > 0) return Math.min(5000, r);
    if (type === "area") return radius;
    return TYPE_SHAPE_RADIUS[type] || TYPE_SHAPE_RADIUS.checkpoint;
}
function normLabel(v) { return String(v === undefined || v === null ? "" : v).replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, MAX_LABEL); }
function normState(v) {
    const s = String(v || "active").toLowerCase();
    return s === "completed" || s === "hidden" ? s : "active";
}
function normType(v) {
    const t = String(v || "checkpoint").toLowerCase();
    if (!TYPE_RADIUS[t]) bad("type must be checkpoint, area or object_placement");
    return t;
}
function resolveAudience(audience) {
    // Returns { all: bool, ids: number[] }.
    if (audience === "all" || audience === undefined || audience === null) {
        // Default audience when omitted: the caller must pass audience explicitly
        // for owner-only markers; "all" is only chosen when actually requested.
        if (audience === "all") return { all: true, ids: [] };
    }
    const list = Array.isArray(audience) ? audience : [audience];
    const ids = [];
    for (const ref of list) {
        if (ref === undefined || ref === null) continue;
        if (typeof ref === "number" && Number.isFinite(ref)) ids.push(ref);
        else if (typeof ref === "object" && ref.id !== undefined) ids.push(ref.id);
    }
    if (!ids.length && audience !== "all") bad("audience must be a player, a player id, an array of them, or \"all\"");
    return { all: false, ids };
}
function playerByRef(ref) {
    if (ref && typeof ref === "object") return ref;
    if (typeof ref === "number") return onlinePlayers.get(ref) || null;
    return null;
}
function audiencePlayers(wp) {
    if (wp.audienceAll) return [...onlinePlayers.values()];
    const out = [];
    for (const id of wp.audienceIds) { const p = onlinePlayers.get(id); if (p && p.connected !== false) out.push(p); }
    return out;
}
function blipAudience(wp) { return wp.audienceAll ? "all" : wp.audienceIds.slice(); }

function normalizeWaypoint(def) {
    if (!def || typeof def !== "object") bad("waypoint definition object is required");
    const type = normType(def.type);
    const aud = resolveAudience(def.audience);
    // `triggerRadius` is the public alias for `radius` (the proximity/zone radius).
    const radiusRaw = Number(def.triggerRadius !== undefined ? def.triggerRadius : def.radius);
    const wp = {
        questId: sanitizeId(def.questId, "questId"),
        id: sanitizeId(def.id, "id"),
        type,
        position: validPosition(def.position),
        radius: Number.isFinite(radiusRaw) && radiusRaw > 0 ? radiusRaw : TYPE_RADIUS[type],
        shapeRadius: normShapeRadius(def.shapeRadius, type, Number.isFinite(radiusRaw) && radiusRaw > 0 ? radiusRaw : TYPE_RADIUS[type]),
        height: normHeight(def.height, type),
        label: normLabel(def.label),
        icon: String(def.icon === undefined || def.icon === null ? DEFAULT_ICON : def.icon).slice(0, 160),
        color: normColor(def.color),
        state: normState(def.state),
        order: Number.isFinite(Number(def.order)) ? Number(def.order) : 0,
        audienceAll: aud.all,
        audienceIds: aud.ids,
        virtualWorld: Number.isFinite(Number(def.virtualWorld)) ? Number(def.virtualWorld) : undefined,
        showOnHud: def.showOnHud !== false,
        // visible:false = invisible action trigger: no 3D cylinder (and no
        // custom-minimap dot), but the waypoint stays synced so the client
        // proximity check keeps running. Use state:"hidden" for fully off.
        visible: def.visible !== false,
        ttlMs: Number.isFinite(Number(def.ttlMs)) && Number(def.ttlMs) > 0 ? Number(def.ttlMs) : 0,
        ttlTimer: null,
    };
    if (wp.type === "area" && !wp.icon) wp.icon = DEFAULT_ICON;
    return wp;
}
function applyPatch(wp, patch) {
    if (!patch || typeof patch !== "object") bad("patch object is required");
    if (patch.position !== undefined) wp.position = validPosition(patch.position);
    if (patch.label !== undefined) wp.label = normLabel(patch.label);
    if (patch.icon !== undefined) wp.icon = String(patch.icon).slice(0, 160);
    if (patch.color !== undefined) wp.color = normColor(patch.color);
    if (patch.state !== undefined) wp.state = normState(patch.state);
    if (patch.type !== undefined) wp.type = normType(patch.type);
    if (patch.radius !== undefined) { const r = Number(patch.radius); if (Number.isFinite(r) && r > 0) wp.radius = r; }
    if (patch.triggerRadius !== undefined) { const r = Number(patch.triggerRadius); if (Number.isFinite(r) && r > 0) wp.radius = r; }
    if (patch.visible !== undefined) wp.visible = patch.visible !== false;
    if (patch.shapeRadius !== undefined) wp.shapeRadius = normShapeRadius(patch.shapeRadius, wp.type, wp.radius);
    if (patch.height !== undefined) wp.height = normHeight(patch.height, wp.type);
    if (patch.showOnHud !== undefined) wp.showOnHud = patch.showOnHud !== false;
    if (patch.order !== undefined && Number.isFinite(Number(patch.order))) wp.order = Number(patch.order);
    if (patch.audience !== undefined) { const aud = resolveAudience(patch.audience); wp.audienceAll = aud.all; wp.audienceIds = aud.ids; }
    if (patch.virtualWorld !== undefined) wp.virtualWorld = Number.isFinite(Number(patch.virtualWorld)) ? Number(patch.virtualWorld) : undefined;
    if (patch.ttlMs !== undefined) { const t = Number(patch.ttlMs); wp.ttlMs = Number.isFinite(t) && t > 0 ? t : 0; }
    return wp;
}
function clientView(wp) {
    return {
        questId: wp.questId, id: wp.id, type: wp.type, position: wp.position,
        radius: wp.radius, triggerRadius: wp.radius, shapeRadius: wp.shapeRadius, height: wp.height,
        visible: wp.visible !== false,
        label: wp.label, icon: wp.icon, color: wp.color,
        state: wp.state, order: wp.order,
        virtualWorld: wp.virtualWorld === undefined ? null : wp.virtualWorld,
    };
}
function publicView(wp) {
    return Object.assign(clientView(wp), {
        audience: wp.audienceAll ? "all" : wp.audienceIds.slice(),
        ttlMs: wp.ttlMs || 0,
    });
}
function blipId(wp) { return wp.questId + ":" + wp.id; }

// ---------------------------------------------------------------------------
// hmp-blips sync (map projection of the registry)
// ---------------------------------------------------------------------------
function blipLabel(wp) { return wp.state === "completed" ? (wp.label + " ✓").slice(0, MAX_LABEL) : wp.label; }
function blipTtl(wp) { return wp.ttlMs > 0 ? Math.max(1, Math.ceil(wp.ttlMs / 1000)) : 0; }
async function syncBlip(wp) {
    const m = markers();
    if (!m) return;
    try {
        if (wp.state === "hidden") {
            try { m.remove(blipId(wp), RESOURCE); } catch (_) {}
            try { m.remove(blipId(wp) + ":area", RESOURCE); } catch (_) {}
            return;
        }
        const common = {
            resource: RESOURCE,
            // Snapshot copy: the blip must stay at these exact static
            // coordinates until a developer explicitly moves the waypoint
            // (create/update). Never pass live/next-player positions here.
            position: { x: wp.position.x, y: wp.position.y, z: wp.position.z },
            label: blipLabel(wp),
            // On the game's HUD compass + minimap + main map (maps show markers
            // since ArcaneMP 1.16). Default true; set showOnHud:false per
            // waypoint to keep a marker map-only.
            showOnHud: wp.showOnHud !== false,
            showDistance: true,
            ttl: blipTtl(wp),
            audience: blipAudience(wp),
        };
        if (wp.virtualWorld !== undefined) common.virtualWorld = wp.virtualWorld;
        await m.upsert(Object.assign({}, common, { id: blipId(wp), kind: "marker", icon: wp.icon || DEFAULT_ICON }));
        if (wp.type === "area") {
            await m.upsert(Object.assign({}, common, { id: blipId(wp) + ":area", kind: "circle", icon: "", radius: Math.max(3, wp.radius / 100) }));
        }
    } catch (error) {
        console.error("[adika713_waypoints] blip sync failed for", blipId(wp), ":", error && error.message);
    }
}
async function unsyncBlip(wp) {
    const m = markers();
    if (!m) return;
    try { m.remove(blipId(wp), RESOURCE); } catch (_) {}
    try { m.remove(blipId(wp) + ":area", RESOURCE); } catch (_) {}
}
function syncRoute(questId) {
    const m = markers();
    if (!m || typeof m.pulse !== "function") return;
    const quest = quests.get(questId);
    if (!quest) return;
    const active = [...quest.values()].filter(w => w.state === "active" && w.type !== "hidden")
        .sort((a, b) => (a.order - b.order) || String(a.id).localeCompare(String(b.id)));
    const first = active[0] || null;
    for (const wp of quest.values()) {
        try { m.pulse(blipId(wp), RESOURCE, first && wp === first); } catch (_) {}
    }
}

// ---------------------------------------------------------------------------
// Client sync (3D shapes)
// ---------------------------------------------------------------------------
function send(p, ev, data) { try { p.emit(ev, JSON.stringify(data || {})); } catch (_) {} }
function syncPlayer(player) {
    if (!player || player.connected === false) return;
    registerPlayer(player);
    const visible = [];
    for (const quest of quests.values()) for (const wp of quest.values()) {
        if (wp.state === "hidden") continue;
        if (wp.audienceAll || wp.audienceIds.includes(player.id)) visible.push(clientView(wp));
    }
    send(player, "adika713_waypoints:sync", { waypoints: visible });
}
// Incremental client sync: mutations send only the changed waypoint
// (adika713_waypoints:upsert / :remove) to its audience players. The full
// adika713_waypoints:sync list is only sent once on connect (syncPlayer).
function sendUpsert(player, wp) { send(player, "adika713_waypoints:upsert", { waypoint: clientView(wp) }); }
function sendRemove(player, questId, id) { send(player, "adika713_waypoints:remove", { questId, id }); }
function syncUpsert(wp, previousAudience) {
    const nowPlayers = audiencePlayers(wp);
    const nowIds = new Set(nowPlayers.map(p => p.id));
    for (const p of nowPlayers) sendUpsert(p, wp);
    if (previousAudience) for (const p of previousAudience) if (!nowIds.has(p.id)) sendRemove(p, wp.questId, wp.id);
}
function armTtl(wp) {
    if (wp.ttlTimer) { clearTimeout(wp.ttlTimer); wp.ttlTimer = null; }
    if (wp.ttlMs > 0) {
        wp.ttlTimer = setTimeout(() => { try { remove(wp.questId, wp.id); } catch (_) {} }, wp.ttlMs);
        if (wp.ttlTimer.unref) wp.ttlTimer.unref();
    }
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------
function create(def) {
    const wp = normalizeWaypoint(def);
    let quest = quests.get(wp.questId);
    if (!quest) { quest = new Map(); quests.set(wp.questId, quest); }
    const previous = quest.get(wp.id);
    if (previous && previous.ttlTimer) clearTimeout(previous.ttlTimer);
    const previousAudience = previous ? audiencePlayers(previous) : null;
    quest.set(wp.id, wp);
    armTtl(wp);
    syncBlip(wp);
    syncRoute(wp.questId);
    syncUpsert(wp, previousAudience);
    return publicView(wp);
}
function findWp(questId, id) {
    const quest = quests.get(sanitizeId(questId, "questId"));
    return quest ? quest.get(sanitizeId(id, "id")) || null : null;
}
function update(questId, id, patch) {
    const wp = findWp(questId, id);
    if (!wp) return null;
    const previousAudience = audiencePlayers(wp);
    applyPatch(wp, patch);
    armTtl(wp);
    syncBlip(wp);
    syncRoute(wp.questId);
    syncUpsert(wp, previousAudience);
    return publicView(wp);
}
function complete(questId, id) { return update(questId, id, { state: "completed" }); }
function remove(questId, id) {
    const quest = quests.get(sanitizeId(questId, "questId"));
    if (!quest) return false;
    const wp = quest.get(sanitizeId(id, "id"));
    if (!wp) return false;
    if (wp.ttlTimer) clearTimeout(wp.ttlTimer);
    const audience = audiencePlayers(wp);
    quest.delete(wp.id);
    if (!quest.size) quests.delete(wp.questId);
    unsyncBlip(wp);
    syncRoute(wp.questId);
    for (const p of audience) sendRemove(p, wp.questId, wp.id);
    return true;
}
function removeQuest(questId) {
    const qid = sanitizeId(questId, "questId");
    const quest = quests.get(qid);
    if (!quest) return 0;
    const removed = [...quest.values()];
    for (const wp of removed) { if (wp.ttlTimer) clearTimeout(wp.ttlTimer); unsyncBlip(wp); }
    quests.delete(qid);
    for (const wp of removed) for (const p of audiencePlayers(wp)) sendRemove(p, wp.questId, wp.id);
    return removed.length;
}
function getForPlayer(playerRef) {
    const player = playerByRef(playerRef);
    const id = player ? player.id : (typeof playerRef === "number" ? playerRef : undefined);
    if (id === undefined) return [];
    const out = [];
    for (const quest of quests.values()) for (const wp of quest.values()) {
        if (wp.audienceAll || wp.audienceIds.includes(id)) out.push(publicView(wp));
    }
    return out;
}
function list(questId) {
    const out = [];
    if (questId === undefined || questId === null) {
        for (const quest of quests.values()) for (const wp of quest.values()) out.push(publicView(wp));
        return out;
    }
    const quest = quests.get(sanitizeId(questId, "questId"));
    if (quest) for (const wp of quest.values()) out.push(publicView(wp));
    return out;
}

// ---------------------------------------------------------------------------
// Proximity entry events (client-detected, server-validated)
// ---------------------------------------------------------------------------
// The client watches distances and reports entries (see client/main.js).
// We re-validate here (waypoint exists, is active, player is in the audience,
// and the server-side position really is inside the trigger radius + lag
// margin) and only then broadcast the public server-local event other
// resources subscribe to:
//   Events.on("adika713_waypoints:server:playerEntered", (data) => { ... });
//   data = { waypointId, questId, playerId, waypoint }
// Fires once per entry: the client re-arms only after the player leaves.
function distCm(a, b) {
    const dx = Number(a && a.x) - Number(b && b.x);
    const dy = Number(a && a.y) - Number(b && b.y);
    const dz = Number(a && a.z) - Number(b && b.z);
    return [dx, dy, dz].every(Number.isFinite) ? Math.sqrt(dx * dx + dy * dy + dz * dz) : Infinity;
}
try {
    Events.onClient("adika713_waypoints:client:playerEntered", (player, raw) => {
        try {
            if (!player || player.id === undefined) return;
            const d = typeof raw === "string" ? JSON.parse(raw) : raw;
            if (!d || typeof d !== "object") return;
            const wp = findWp(d.questId, d.waypointId);
            if (!wp || wp.state !== "active") return;
            if (!wp.audienceAll && !wp.audienceIds.includes(player.id)) return;
            const p = player.position;
            if (p && distCm(p, wp.position) > wp.radius + 200) return; // spoof/lag guard
            const payload = {
                waypointId: wp.id,
                questId: wp.questId,
                playerId: player.id,
                waypoint: publicView(wp),
            };
            if (typeof Events.emit === "function") Events.emit("adika713_waypoints:server:playerEntered", payload);
            // Demo feedback for the /questwp invisible test zone.
            if (wp.questId === "test" && wp.id === "invisible") say(player, "Beléptél a láthatatlan tesztzónába! Lépj ki belőle, majd vissza a teszthez.");
        } catch (_) {}
    });
} catch (_) {}
// Symmetric exit report (client fires it when leaving a radius it was inside).
try {
    Events.onClient("adika713_waypoints:client:playerExited", (player, raw) => {
        try {
            if (!player || player.id === undefined) return;
            const d = typeof raw === "string" ? JSON.parse(raw) : raw;
            if (!d || typeof d !== "object") return;
            const wp = findWp(d.questId, d.waypointId);
            if (!wp) return;
            if (!wp.audienceAll && !wp.audienceIds.includes(player.id)) return;
            const payload = {
                waypointId: wp.id,
                questId: wp.questId,
                playerId: player.id,
                waypoint: publicView(wp),
            };
            if (typeof Events.emit === "function") Events.emit("adika713_waypoints:server:playerExited", payload);
            if (wp.questId === "test" && wp.id === "invisible") say(player, "Kiléptél a láthatatlan tesztzónából. Lépj vissza a belépés-üzenetért.");
        } catch (_) {}
    });
} catch (_) {}

// ---------------------------------------------------------------------------
// Native GPS navigation route (Blips.setRoute on the client)
// ---------------------------------------------------------------------------
// The host exposes Blips.setRoute(targetKey, label) / Blips.clearRoute() on
// the client (ArcaneMP docs "Map markers — Routes"; targets are hmp-blips
// keys "hmp:<resource>:<id>"). SetNavigationRoute therefore creates a normal
// waypoint (which also pulses as the quest's next objective and carries the
// HUD distance readout as built-in fallback) and tells each audience client
// to draw the game's gold route to that blip. On hosts without setRoute the
// client logs once and the pulse+distance fallback remains.
const NAV_QUEST = "navigation";
const NAV_ID = "route";
function navBlipKey(wp) {
    return "hmp:" + RESOURCE + ":" + wp.questId + ":" + wp.id + (wp.type === "area" ? ":area" : "");
}
function normCoords(c) {
    if (Array.isArray(c)) return validPosition({ x: c[0], y: c[1], z: c[2] });
    return validPosition(c);
}
function SetNavigationRoute(a, b, c) {
    // Forms:
    //   SetNavigationRoute({ x, y, z }, "Label", { audience, ... })
    //   SetNavigationRoute([x, y, z], "Label", { audience, ... })
    //   SetNavigationRoute({ position|coords, label, audience, questId?, id?, ... })
    let def = {};
    if (Array.isArray(a) || (a && typeof a === "object" && a.x !== undefined && a.position === undefined && a.coords === undefined)) {
        const options = (b && typeof b === "object") ? b : (c || {});
        def = Object.assign({}, options, {
            position: normCoords(a),
            label: typeof b === "string" ? b : (options.label || ""),
        });
    } else if (a && typeof a === "object") {
        def = Object.assign({}, a);
        if (typeof b === "string") def.label = b;
        if (b && typeof b === "object") def = Object.assign({}, b, def);
        def.position = normCoords(def.position !== undefined ? def.position : def.coords);
    } else {
        bad("SetNavigationRoute requires coordinates or a waypoint definition");
    }
    const wp = create(Object.assign({}, def, {
        questId: def.questId || NAV_QUEST,
        id: def.id || NAV_ID,
        type: def.type || "checkpoint",
        order: def.order !== undefined ? def.order : -1000, // wins the route pulse
    }));
    const internal = findWp(wp.questId, wp.id);
    const payload = {
        questId: wp.questId, id: wp.id, key: navBlipKey(wp),
        label: wp.label, position: wp.position, type: wp.type,
    };
    if (internal) for (const p of audiencePlayers(internal)) send(p, "adika713_waypoints:navigate", payload);
    return wp;
}
function ClearNavigationRoute(questId, id) {
    const qid = questId || NAV_QUEST;
    const wid = id || NAV_ID;
    let internal = null;
    try { internal = findWp(qid, wid); } catch (_) { return false; }
    if (!internal) return false;
    const audience = audiencePlayers(internal);
    const payload = { questId: internal.questId, id: internal.id, key: navBlipKey(internal) };
    const ok = remove(internal.questId, internal.id);
    if (ok) for (const p of audience) send(p, "adika713_waypoints:navigate:clear", payload);
    return ok;
}

const api = {
    CreateWaypoint: create,
    UpdateWaypoint: update,
    CompleteWaypoint: complete,
    RemoveWaypoint: remove,
    RemoveQuestWaypoints: removeQuest,
    GetWaypointsForPlayer: getForPlayer,
    ListWaypoints: list,
    SetNavigationRoute,
    ClearNavigationRoute,
    // Lowercase aliases kept for convenience / backwards compatibility.
    create, update, complete, remove, removeQuest, getForPlayer, list,
    setNavigationRoute: SetNavigationRoute,
    clearNavigationRoute: ClearNavigationRoute,
};
try { for (const [name, value] of Object.entries(api)) Exports.register(name, value); }
catch (error) { console.error("[adika713_waypoints] export registration failed:", error && error.message); }

// Late-joining/reconnecting players get their current set immediately.
try { Events.on("playerConnect", (player) => { registerPlayer(player); setTimeout(() => syncPlayer(player), 1500); }); } catch (_) {}

// ---------------------------------------------------------------------------
// Test command: /questwp test|normal|waypoint|invisible|list|complete|remove|clear
// ---------------------------------------------------------------------------
function say(p, text) {
    try { p.emit("academy:chat:local", "[adika713_waypoints] " + text); }
    catch (_) { try { p.sendChat("[adika713_waypoints] " + text); } catch (_) {} }
}
function playerYaw(player) {
    try {
        const r = player.rotation;
        const y = r && Number.isFinite(Number(r.yaw)) ? Number(r.yaw) : (Number.isFinite(Number(player.yaw)) ? Number(player.yaw) : 0);
        return y * Math.PI / 180;
    } catch (_) { return 0; }
}
function offsetPos(player, fwdCm, rightCm) {
    const p = player.position;
    const a = playerYaw(player);
    const fx = Math.cos(a), fy = Math.sin(a);
    const rx = Math.cos(a - Math.PI / 2), ry = Math.sin(a - Math.PI / 2);
    return { x: p.x + fx * fwdCm + rx * rightCm, y: p.y + fy * fwdCm + ry * rightCm, z: p.z };
}
function testQuest(player) {
    removeQuest("test");
    const steps = [
        { id: "step1", label: "1. cél — Első pont", color: [1, 0.78, 0.3], at: offsetPos(player, 450, 0) },
        { id: "step2", label: "2. cél — Második pont", color: [0.3, 0.9, 0.4], at: offsetPos(player, 150, 650) },
        { id: "step3", label: "3. cél — Harmadik pont", color: [0.35, 0.6, 1], at: offsetPos(player, 900, 500) },
    ];
    steps.forEach((s, i) => create({
        questId: "test", id: s.id, type: "checkpoint", position: s.at,
        radius: 150, shapeRadius: 100, height: 150,
        label: s.label, color: s.color, order: i + 1, audience: player,
    }));
    say(player, "Teszt küldetés létrehozva: 3 ellenőrzőpont körülötted. Fejezd be őket: /questwp complete test step1");
}
function feetPos(player) {
    const p = player.position;
    return { x: Number(p.x), y: Number(p.y), z: Number(p.z) };
}
function testNormal(player) {
    // Standard visible Action CP exactly at the player's feet.
    create({
        questId: "test", id: "normal", type: "checkpoint", position: feetPos(player),
        radius: 150, shapeRadius: 100, height: 150,
        label: "Teszt ellenőrzőpont (normál)", color: [1, 0.78, 0.3], order: 1, audience: player,
    });
    say(player, "Normál ellenőrzőpont a lábadnál. Törlés: /questwp clear");
}
function testWaypointNav(player) {
    // Navigation waypoint 5 m ahead of the player + native gold GPS route to
    // it. (Spawning the target at the player's own feet makes a zero-length
    // route the game cannot draw.)
    SetNavigationRoute({
        position: offsetPos(player, 500, 0), label: "Teszt navigáció", audience: player,
        questId: "test-nav", id: "waypoint", color: [1, 0.78, 0.3],
    });
    say(player, "Arany GPS-útvonal beállítva az 5 méterrel előtted lévő tesztnavigációs pontra. Törlés: /questwp clear");
}
function testInvisible(player) {
    // Invisible trigger zone at the player's feet; entry/exit demo chats are
    // sent by the playerEntered/playerExited handlers above.
    create({
        questId: "test", id: "invisible", type: "checkpoint", position: feetPos(player),
        triggerRadius: 300, visible: false,
        label: "Láthatatlan tesztzóna", audience: player,
    });
    say(player, "Láthatatlan zóna a lábadnál (3 m sugár). Lépj ki belőle és vissza – minden belépésnél üzenetet kapsz.");
}
function clearForPlayer(player) {
    // Remove every waypoint targeted at this player (incl. the test quests
    // and the test navigation route); world-shared ("all") waypoints and
    // other players' waypoints are left alone, except any leftover shared
    // copies in the legacy "test" quest.
    let n = 0;
    const targets = [];
    for (const quest of quests.values()) for (const wp of quest.values()) {
        if (!wp.audienceAll && wp.audienceIds.includes(player.id)) targets.push([wp.questId, wp.id]);
    }
    for (const [qid, wid] of targets) if (remove(qid, wid)) n++;
    n += removeQuest("test");
    return n;
}
Events.on("chatCommand", (player, message, command) => {
    const cmd = String(command || "").toLowerCase();
    if (cmd !== "questwp") return;
    if (!CONFIG.allowTestCommandForAll) { say(player, "A tesztparancs kikapcsolva van ezen a szerveren."); return; }
    const args = String(message || "").trim().split(/\s+/).filter(Boolean);
    if (args.length && args[0].replace(/^\//, "").toLowerCase() === cmd) args.shift();
    const sub = String(args[0] || "test").toLowerCase();
    try {
        if (sub === "test") { testQuest(player); return; }
        if (sub === "normal") { testNormal(player); return; }
        if (sub === "waypoint") { testWaypointNav(player); return; }
        if (sub === "invisible") { testInvisible(player); return; }
        if (sub === "clear") { const n = clearForPlayer(player); say(player, "Minden téged érintő aktív pont törölve (" + n + " db)."); return; }
        if (sub === "list") {
            const mine = getForPlayer(player);
            say(player, mine.length ? "Aktív pontjaid: " + mine.map(w => w.questId + ":" + w.id + " (" + w.state + ")").join(", ") : "Nincs aktív pontod.");
            return;
        }
        if (sub === "complete") {
            const wp = complete(args[1] || "test", args[2] || "");
            say(player, wp ? "Kész: " + wp.questId + ":" + wp.id : "Nincs ilyen pont.");
            return;
        }
        if (sub === "remove") {
            const ok = remove(args[1] || "test", args[2] || "");
            say(player, ok ? "Pont törölve." : "Nincs ilyen pont.");
            return;
        }
        say(player, "Használat: /questwp test|normal|waypoint|invisible|list|complete <quest> <id>|remove <quest> <id>|clear");
    } catch (error) {
        say(player, "Hiba: " + (error && error.message || error));
    }
});

Events.on("resourceStop", (name) => {
    if (name !== RESOURCE) return;
    for (const quest of quests.values()) for (const wp of quest.values()) if (wp.ttlTimer) clearTimeout(wp.ttlTimer);
    quests.clear();
});

console.log("[adika713_waypoints] ready; hmp-blips:", markers() ? "linked" : "unavailable (shapes only)");
