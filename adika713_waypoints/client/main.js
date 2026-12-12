// adika713_waypoints (client): renders quest waypoints as 3D Shapes cylinders,
// watches proximity for entry triggers, and draws the native gold GPS route
// (Blips.setRoute) when the server asks for navigation.
// Map icons arrive through the hmp-blips server sync; this script only owns
// the world-space checkpoint geometry.

(function () {
    const RESOURCE = "adika713_waypoints";
    const shapes = new Map();   // shapeKey -> public waypoint currently drawn
    const current = new Map();  // shapeKey -> latest synced waypoint (incl. invisible)
    const inside = new Set();   // shapeKeys the player is currently inside of

    const parse = (v) => { try { return typeof v === "string" ? JSON.parse(v) : v; } catch (_) { return null; } };
    const keyOf = (wp) => "adika713_waypoints:" + wp.questId + ":" + wp.id;
    const blipKeyOf = (questId, id, type) => "hmp:adika713_waypoints:" + questId + ":" + id + (type === "area" ? ":area" : "");

    // Default cylinder sizes in centimetres. checkpoint: 1 m radius, 1.5 m tall
    // standard RPG pillar; object_placement slightly smaller; area is a low
    // wide zone disc. Server-sent height/shapeRadius always win over these.
    const TYPE_METRICS = {
        checkpoint: { height: 150, fillA: 0.16 },
        object_placement: { height: 120, fillA: 0.22 },
        area: { height: 100, fillA: 0.10 },
    };

    function colorOf(wp) {
        if (wp.state === "completed") return { r: 0.25, g: 0.9, b: 0.35 };
        const c = wp.color;
        if (typeof c === "string") {
            const m = /^#?([0-9a-f]{6})$/i.exec(c.trim());
            if (m) {
                const n = parseInt(m[1], 16);
                return { r: ((n >> 16) & 255) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255 };
            }
        }
        const arr = Array.isArray(c) ? c : [1, 0.78, 0.3];
        const f = (v, d) => { const n = Number(v); return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : d; };
        return { r: f(arr[0], 1), g: f(arr[1], 0.78), b: f(arr[2], 0.3) };
    }

    function destroyKey(k) {
        if (!shapes.has(k)) return;
        shapes.delete(k);
        try { Shapes.destroy(k); } catch (_) {}
    }

    function drawWaypoint(wp) {
        const k = keyOf(wp);
        destroyKey(k);
        // Invisible action triggers: no 3D cylinder, but the waypoint stays in
        // `current` so the proximity watcher below keeps tracking it.
        if (wp.visible === false) return;
        const p = wp.position || {};
        if (![p.x, p.y, p.z].every(Number.isFinite)) return;
        const m = TYPE_METRICS[wp.type] || TYPE_METRICS.checkpoint;
        const col = colorOf(wp);
        const heightRaw = Number(wp.height);
        const height = Number.isFinite(heightRaw) && heightRaw > 0 ? Math.min(3000, Math.max(10, heightRaw)) : m.height;
        const srRaw = Number(wp.shapeRadius);
        const radius = Number.isFinite(srRaw) && srRaw > 0 ? Math.min(5000, srRaw) : (Number(wp.radius) > 0 ? Number(wp.radius) : 100);
        const completed = wp.state === "completed";
        try {
            Shapes.create(k, {
                type: "cylinder",
                // The waypoint position is the GROUND point: in this runtime the
                // shape's z anchors at its base, so the column rises from p.z.
                // (The previous "+height/2 centre" offset floated ~half the
                // pillar above the ground in-game.) A 5 cm sink avoids z-fighting.
                center: { x: p.x, y: p.y, z: p.z - 5 },
                radius,
                height,
                segments: 48,
                color: { r: col.r, g: col.g, b: col.b, a: 0.95 },
                fill: { r: col.r, g: col.g, b: col.b, a: completed ? 0.08 : m.fillA },
            });
            shapes.set(k, wp);
        } catch (error) {
            console.log("[adika713_waypoints] shape failed for " + k + ": " + error);
        }
    }

    // HUD bridge: let academy-ui's custom minimap draw blip dots. Rebuilt from
    // `current` on every mutation (rare), never on a tick. Invisible triggers
    // are excluded so their positions stay secret here (the native map blip
    // is governed server-side by showOnHud/state).
    function emitHud() {
        try {
            Events.emit("adika713_waypoints:hud", {
                waypoints: [...current.values()]
                    .filter((wp) => wp.visible !== false)
                    .map((wp) => ({
                        questId: wp.questId, id: wp.id, position: wp.position,
                        color: wp.color, state: wp.state, order: wp.order, label: wp.label,
                    })),
            });
        } catch (_) {}
    }

    // -----------------------------------------------------------------------
    // Native GPS route: Blips.setRoute(key, label) draws the game's gold
    // mission route to a live hmp-blips marker/circle key. The blip is
    // created server-side (hmp-blips), possibly after our navigate event
    // arrives, so retry until the game accepts the route; every attempt is
    // logged (console + summary notify) for field debugging. If the host
    // never accepts a route, fall back to a Shapes guide line from the
    // player to the target (updated at 1 Hz) plus the pulsed marker/distance.
    // -----------------------------------------------------------------------
    const NAVLINE_KEY = "adika713_waypoints:navline";
    let pendingRoute = null;  // { key, label, questId, id, position, tries, attempt }
    let activeRouteKey = null;
    let fallbackRoute = null; // { key, position }
    let fallbackTimer = null;
    let routeTimer = null;

    function routeNotify(msg) {
        console.log("[adika713_waypoints] route: " + msg);
        try { if (typeof Game !== "undefined" && typeof Game.notify === "function") Game.notify(msg); } catch (_) {}
    }
    function nativeBlips() {
        try { return typeof Blips !== "undefined" ? Blips : null; } catch (_) { return null; }
    }
    // The player's own map waypoint wins the minimap while placed and scripts
    // cannot clear it through the documented API (no clearPlayerWaypoint in
    // the host types). Probe a few candidate names anyway; if none exist we
    // tell the player (below) to remove their purple marker manually.
    function tryClearPlayerWaypoint(B) {
        for (const name of ["clearPlayerWaypoint", "clearWaypoint", "setPlayerWaypoint", "setWaypoint"]) {
            if (typeof B[name] !== "function") continue;
            try {
                if (name.startsWith("set")) B[name](null); else B[name]();
                return name;
            } catch (_) {}
        }
        return null;
    }
    function drawNavLine() {
        if (!fallbackRoute) return;
        let pos = null;
        try {
            if (typeof LocalPlayer !== "undefined" && typeof LocalPlayer.getPosition === "function") pos = LocalPlayer.getPosition();
        } catch (_) { pos = null; }
        const t = fallbackRoute.position || {};
        if (!pos || ![pos.x, pos.y, pos.z, t.x, t.y, t.z].every(Number.isFinite)) return;
        try {
            Shapes.create(NAVLINE_KEY, {
                type: "line",
                from: { x: pos.x, y: pos.y, z: pos.z + 120 },
                to: { x: t.x, y: t.y, z: t.z + 180 },
                thickness: 6,
                color: { r: 1, g: 0.78, b: 0.3, a: 0.9 },
                fill: null,
            });
        } catch (error) {
            console.log("[adika713_waypoints] nav line failed: " + error);
            stopFallback();
        }
    }
    function startFallback(route) {
        fallbackRoute = { key: route.key, position: route.position };
        drawNavLine();
        if (!fallbackTimer) fallbackTimer = setInterval(drawNavLine, 1000);
    }
    function stopFallback() {
        fallbackRoute = null;
        if (fallbackTimer) { clearInterval(fallbackTimer); fallbackTimer = null; }
        try { Shapes.destroy(NAVLINE_KEY); } catch (_) {}
    }
    function fallbackMessage(B) {
        let own = null;
        try { if (B && typeof B.waypoint === "function") own = B.waypoint(); } catch (_) {}
        return own
            ? "Az arany útvonal nem jelenik meg a minimapon, mert a saját lila jelölőd felülírja. Töröld azt a térképen; addig az arany tartalékvonalat és a térkép-távolságot kövesd."
            : "Az arany GPS-útvonal nem érhető el – kövesd az arany tartalékvonalat és a térképen látható távolságot.";
    }
    function tryRoute() {
        routeTimer = null;
        if (!pendingRoute) return;
        pendingRoute.attempt++;
        const B = nativeBlips();
        if (!B || typeof B.setRoute !== "function") {
            console.log("[adika713_waypoints] route attempt " + pendingRoute.attempt + ": Blips.setRoute MISSING (typeof Blips=" + typeof B + ")");
            const route = pendingRoute;
            pendingRoute = null;
            startFallback(route);
            routeNotify("GPS-útvonal nem érhető el ezen a gazdagépen – tartalékvonal aktiválva.");
            return;
        }
        if (!pendingRoute.probed) {
            pendingRoute.probed = true;
            const cleared = tryClearPlayerWaypoint(B);
            console.log("[adika713_waypoints] route: player-waypoint clear probe -> " + (cleared || "no native clear function (purple waypoint is player-owned)"));
        }
        let ok = false, err = "";
        try { ok = B.setRoute(pendingRoute.key, pendingRoute.label || undefined); } catch (e) { err = String((e && e.message) || e); }
        console.log("[adika713_waypoints] route attempt " + pendingRoute.attempt + ": setRoute(" + pendingRoute.key + ") -> " + ok + (err ? " err=" + err : ""));
        if (pendingRoute.attempt === 1) routeNotify("GPS-útvonal kérése (route attempt 1 naplózva a konzolban).");
        if (ok) {
            activeRouteKey = pendingRoute.key;
            pendingRoute = null;
            stopFallback();
            routeNotify("Arany GPS-útvonal beállítva.");
            return;
        }
        if (--pendingRoute.tries <= 0) {
            const route = pendingRoute;
            pendingRoute = null;
            startFallback(route);
            routeNotify(fallbackMessage(B));
            return;
        }
        routeTimer = setTimeout(tryRoute, 250);
    }
    function clearRouteFor(key) {
        if (routeTimer) { clearTimeout(routeTimer); routeTimer = null; }
        if (pendingRoute && (!key || pendingRoute.key === key)) pendingRoute = null;
        if (fallbackRoute && (!key || fallbackRoute.key === key)) stopFallback();
        if (activeRouteKey && (!key || activeRouteKey === key)) {
            const B = nativeBlips();
            try {
                if (B && typeof B.clearRoute === "function") {
                    const routed = typeof B.route === "function" ? B.route() : null;
                    if (!key || routed === key) B.clearRoute();
                }
            } catch (_) {}
            activeRouteKey = null;
        }
    }

    Events.on("adika713_waypoints:navigate", (raw) => {
        const d = parse(raw) || {};
        if (!d.key) return;
        stopFallback();
        pendingRoute = { key: d.key, label: d.label || "", questId: d.questId, id: d.id, position: d.position, tries: 40, attempt: 0, probed: false };
        tryRoute();
    });

    Events.on("adika713_waypoints:navigate:clear", (raw) => {
        const d = parse(raw) || {};
        clearRouteFor(d.key);
    });

    // The routed hmp-blips marker landing is the usual missing precondition:
    // retry immediately when our target key is (re-)set by hmp-blips.
    Events.on("hmp-blips:set", (raw) => {
        const d = parse(raw);
        if (d && pendingRoute && d.key === pendingRoute.key) tryRoute();
    });

    // -----------------------------------------------------------------------
    // Proximity entry/exit triggers: fire once per entry into an active
    // waypoint's trigger radius; re-arms only after the player leaves (or it
    // despawns). Applies to invisible triggers and visible checkpoints alike.
    // The server re-validates position/audience before broadcasting events.
    // Entering the routed destination also clears the GPS route/line.
    // -----------------------------------------------------------------------
    function checkProximity() {
        let pos = null;
        try {
            if (typeof LocalPlayer !== "undefined" && typeof LocalPlayer.getPosition === "function") pos = LocalPlayer.getPosition();
        } catch (_) { pos = null; }
        if (!pos || ![pos.x, pos.y, pos.z].every(Number.isFinite)) return;
        for (const [k, wp] of current) {
            const p = wp.position || {};
            if (wp.state !== "active" || ![p.x, p.y, p.z].every(Number.isFinite)) { inside.delete(k); continue; }
            const r = Number(wp.triggerRadius !== undefined ? wp.triggerRadius : wp.radius);
            if (!Number.isFinite(r) || r <= 0) continue;
            const dx = pos.x - p.x, dy = pos.y - p.y, dz = pos.z - p.z;
            const isIn = (dx * dx + dy * dy + dz * dz) <= r * r;
            if (isIn && !inside.has(k)) {
                inside.add(k);
                const rk = blipKeyOf(wp.questId, wp.id, wp.type);
                if ((activeRouteKey && (activeRouteKey === rk || activeRouteKey === rk.replace(/:area$/, ""))) ||
                    (fallbackRoute && fallbackRoute.key === rk) ||
                    (pendingRoute && pendingRoute.key === rk)) {
                    clearRouteFor(rk);
                    routeNotify("Megérkeztél a célhoz – a GPS-útvonal törölve.");
                }
                try {
                    Events.emitServer("adika713_waypoints:client:playerEntered", JSON.stringify({ questId: wp.questId, waypointId: wp.id }));
                } catch (_) {}
            } else if (!isIn && inside.has(k)) {
                inside.delete(k);
                try {
                    Events.emitServer("adika713_waypoints:client:playerExited", JSON.stringify({ questId: wp.questId, waypointId: wp.id }));
                } catch (_) {}
            }
        }
    }

    // -----------------------------------------------------------------------
    // Incremental + full sync application. Full sync only on connect;
    // mutations arrive as single upsert/remove events (Phase 14 perf fix),
    // so idle clients never rebuild shapes or HUD lists per tick.
    // -----------------------------------------------------------------------
    function applyUpsert(wp) {
        if (!wp || !wp.questId || !wp.id) return;
        const k = keyOf(wp);
        if (wp.state === "hidden") { applyRemove(wp.questId, wp.id); return; }
        current.set(k, wp);
        drawWaypoint(wp);
        if (pendingRoute && pendingRoute.questId === wp.questId && pendingRoute.id === wp.id) tryRoute();
        emitHud();
    }
    function applyRemove(questId, id) {
        const k = "adika713_waypoints:" + questId + ":" + id;
        const prev = current.get(k);
        destroyKey(k);
        current.delete(k);
        inside.delete(k);
        if (prev) {
            const rk = blipKeyOf(questId, id, prev.type);
            if (activeRouteKey === rk || (fallbackRoute && fallbackRoute.key === rk) || (pendingRoute && pendingRoute.key === rk)) clearRouteFor(rk);
        }
        emitHud();
    }

    Events.on("adika713_waypoints:upsert", (raw) => {
        const d = parse(raw) || {};
        applyUpsert(d.waypoint);
    });

    Events.on("adika713_waypoints:remove", (raw) => {
        const d = parse(raw) || {};
        if (d.questId && d.id) applyRemove(d.questId, d.id);
    });

    Events.on("adika713_waypoints:sync", (raw) => {
        const d = parse(raw) || {};
        const list = Array.isArray(d.waypoints) ? d.waypoints : [];
        const incoming = new Set(list.map(keyOf));
        for (const k of [...shapes.keys()]) if (!incoming.has(k)) destroyKey(k);
        current.clear();
        for (const wp of list) { current.set(keyOf(wp), wp); drawWaypoint(wp); }
        for (const k of [...inside]) if (!incoming.has(k)) inside.delete(k);
        // The routed blip may only exist now that this sync landed: retry once.
        if (pendingRoute && list.some((wp) => wp.questId === pendingRoute.questId && wp.id === pendingRoute.id)) tryRoute();
        emitHud();
    });

    Events.on("resourceStop", (name) => {
        if (name !== RESOURCE) return;
        for (const k of [...shapes.keys()]) destroyKey(k);
        shapes.clear();
        current.clear();
        inside.clear();
        clearRouteFor(activeRouteKey || (pendingRoute && pendingRoute.key) || (fallbackRoute && fallbackRoute.key));
        stopFallback();
    });

    setInterval(checkProximity, 250);

    console.log("[adika713_waypoints] client ready.");
})();
