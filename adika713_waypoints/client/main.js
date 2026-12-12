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

    // -----------------------------------------------------------------------
    // Proximity entry triggers: fire once per entry into an active waypoint's
    // trigger radius; re-arms only after the player leaves (or it despawns).
    // Applies to invisible triggers and visible checkpoints alike. The server
    // re-validates position/audience before broadcasting the public event.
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
    setInterval(checkProximity, 250);

    // -----------------------------------------------------------------------
    // Native GPS route: Blips.setRoute(key, label) draws the game's gold
    // mission route to a live hmp-blips marker/circle key. The blip is
    // created server-side (hmp-blips), possibly after our navigate event
    // arrives, so retry briefly until the game accepts the route. Hosts
    // without Blips.setRoute fall back to the pulsed marker + HUD distance.
    // -----------------------------------------------------------------------
    let pendingRoute = null; // { key, label, questId, id, tries }
    let routeTimer = null;
    let routeWarned = false;

    function nativeBlips() {
        try { return typeof Blips !== "undefined" ? Blips : null; } catch (_) { return null; }
    }
    function tryRoute() {
        routeTimer = null;
        if (!pendingRoute) return;
        const B = nativeBlips();
        if (!B || typeof B.setRoute !== "function") {
            if (!routeWarned) {
                routeWarned = true;
                console.log("[adika713_waypoints] native Blips.setRoute unavailable on this host; fallback: pulsed marker + distance readout.");
            }
            pendingRoute = null;
            return;
        }
        let ok = false;
        try { ok = B.setRoute(pendingRoute.key, pendingRoute.label || undefined); } catch (_) { ok = false; }
        if (ok) { pendingRoute = null; return; }
        if (--pendingRoute.tries <= 0) { pendingRoute = null; return; }
        routeTimer = setTimeout(tryRoute, 200);
    }
    function clearRouteFor(key) {
        if (routeTimer) { clearTimeout(routeTimer); routeTimer = null; }
        const wasPending = pendingRoute && (!key || pendingRoute.key === key);
        pendingRoute = null;
        const B = nativeBlips();
        try {
            if (B && typeof B.clearRoute === "function") {
                const routed = typeof B.route === "function" ? B.route() : null;
                if (wasPending || !key || routed === key) B.clearRoute();
            }
        } catch (_) {}
    }

    Events.on("adika713_waypoints:navigate", (raw) => {
        const d = parse(raw) || {};
        if (!d.key) return;
        pendingRoute = { key: d.key, label: d.label || "", questId: d.questId, id: d.id, tries: 15 };
        tryRoute();
    });

    Events.on("adika713_waypoints:navigate:clear", (raw) => {
        const d = parse(raw) || {};
        clearRouteFor(d.key);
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
        if (pendingRoute && (pendingRoute.questId === undefined || list.some((wp) => wp.questId === pendingRoute.questId && wp.id === pendingRoute.id))) tryRoute();
        // Let the HUD (academy-ui custom minimap) draw blip dots: local event,
        // same pattern as academy-radial -> academy-ui "academy:menu:visible".
        // Invisible triggers are excluded so their positions stay secret here
        // (the native map blip is governed server-side by showOnHud/state).
        try {
            Events.emit("adika713_waypoints:hud", {
                waypoints: list.filter((wp) => wp.visible !== false).map((wp) => ({
                    questId: wp.questId, id: wp.id, position: wp.position,
                    color: wp.color, state: wp.state, order: wp.order, label: wp.label,
                })),
            });
        } catch (_) {}
    });

    Events.on("resourceStop", (name) => {
        if (name !== RESOURCE) return;
        for (const k of [...shapes.keys()]) destroyKey(k);
        shapes.clear();
        current.clear();
        inside.clear();
        if (pendingRoute) clearRouteFor(pendingRoute.key);
    });

    console.log("[adika713_waypoints] client ready.");
})();
