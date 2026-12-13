// adika713_camera (client): Wizard Camera mode + gallery.
//
// Screenshot reality check (ArcaneMP 1.18.0): there is NO first-person
// screenshot native (no screenshotBasic/saveScreenshot). The only documented
// render-to-PNG path is MapCapture — a top-down orthographic capture around a
// point — whose PNG is returned as a data URI via MapCapture.lastImage().
// So a "photo" here is a bird's-eye portrait of the scene around the player,
// shot with the player's yaw (photo top = facing direction). The moving-photo
// effect is a burst: 4 MapCapture frames ~300 ms apart, cycled like a GIF in
// the gallery / newspaper. Zoom = smaller capture extent.
//
// Camera mode: /camera toggles the overlay (vignette + reticle). Space or the
// shutter button fires the burst (overlay hides while frames are taken);
// +/- or wheel zooms. G opens the gallery.

(function () {
    const RESOURCE = "adika713_camera";
    const URL = "fw://resources/adika713_camera/client/ui/index.html";
    const CAPTURE_NAME_PREFIX = "adika_photo_";
    const BURST_FRAMES = 4;
    const CAPTURE_SIZE = 512;
    const IMAGE_CAP = 1200000;       // bytes per frame (lastImage cap)
    const ZOOM_MIN = 600, ZOOM_MAX = 6000, ZOOM_DEFAULT = 2500;

    const parse = (raw) => {
        if (raw && typeof raw === "object") return raw;
        try { return JSON.parse(String(raw || "{}")) || {}; } catch (_) { return {}; }
    };
    function notify(msg) {
        console.log("[adika713_camera] " + msg);
        try { if (typeof Game !== "undefined" && typeof Game.notify === "function") Game.notify(msg); } catch (_) {}
    }
    function mapCapture() {
        try { return typeof MapCapture !== "undefined" ? MapCapture : null; } catch (_) { return null; }
    }

    let view = null;
    let mode = "off";                // off | camera | gallery
    let zoomExtent = ZOOM_DEFAULT;
    let galleryPhotos = [];          // metadata (+preview) from the server
    let burst = null;                // { frames, attempt, x,y,z,yaw,extent, timer }

    function ensureView() {
        if (view !== null) return view;
        try {
            view = Web.createView(URL, { width: 0, height: 0, x: 0, y: 0, zIndex: 270, visible: true, focus: false });
        } catch (e) {
            console.log("[adika713_camera] Web.createView failed: " + (e && e.message || e));
            return null;
        }
        if (!view) return null;
        Web.on(view, "cam:action", (raw) => {
            const d = parse(raw);
            const action = String(d.action || "");
            if (action === "ready") { emitState(); return; }
            if (action === "shoot") { startBurst(); return; }
            if (action === "zoomIn") { setZoom(zoomExtent * 0.8); return; }
            if (action === "zoomOut") { setZoom(zoomExtent / 0.8); return; }
            if (action === "openGallery") { setMode("gallery"); toServer("getGallery", {}); return; }
            if (action === "openCamera") { setMode("camera"); return; }
            if (action === "close") { setMode("off"); return; }
            if (action === "selectPhoto") { toServer("getPhoto", { photoId: d.photoId }); return; }
            if (action === "deletePhoto") { toServer("deletePhoto", { photoId: d.photoId }); return; }
        });
        return view;
    }
    function toServer(action, data) {
        try { Events.emitServer("adika713_camera:client:" + action, JSON.stringify(data || {})); }
        catch (e) { console.log("[adika713_camera] emitServer " + action + " failed: " + (e && e.message || e)); }
    }
    function emit(event, data) {
        if (!ensureView()) return;
        try { Web.emit(view, event, data || {}); } catch (_) {}
    }
    function emitState(extra) {
        emit("cam:state", Object.assign({ mode, zoomExtent, photos: galleryPhotos }, extra || {}));
    }
    function applyFocus() {
        if (!view) return;
        try { Web.focusView(view, mode !== "off"); } catch (_) {}
    }
    function setMode(next) {
        mode = next;
        if (mode === "off" && burst) cancelBurst("A kamera bezárva.");
        emitState();
        applyFocus();
    }
    function setZoom(extent) {
        zoomExtent = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, Math.round(extent)));
        emit("cam:zoom", { extent: zoomExtent });
    }

    // -----------------------------------------------------------------------
    // Burst capture: BURST_FRAMES MapCapture frames, waiting for each
    // mapCaptured event (busy gate), ~300 ms apart. Our overlay is hidden
    // while shooting so it never lands in a frame (MapCapture renders the
    // world offscreen, but the hide also gives the classic shutter feel).
    // -----------------------------------------------------------------------
    function playerFrame() {
        let pos = null, rot = null;
        try { pos = LocalPlayer.getPosition(); } catch (_) {}
        try { rot = LocalPlayer.getRotation(); } catch (_) {}
        if (!pos) return null;
        return { x: pos.x, y: pos.y, z: pos.z || 0, yaw: rot ? (Number(rot.yaw) || 0) : 0 };
    }
    function startBurst() {
        if (mode !== "camera") return;
        if (burst) { notify("Már készül egy fotó…"); return; }
        const MC = mapCapture();
        if (!MC || typeof MC.capture !== "function") {
            notify("A fotós rendszer nem érhető el ezen a szerveren (MapCapture hiányzik).");
            return;
        }
        const at = playerFrame();
        if (!at) { notify("Helyzet nem állapítható meg – a fotó nem készült el."); return; }
        burst = {
            frames: [], attempt: 0, retries: 0,
            x: at.x, y: at.y, z: at.z, yaw: at.yaw, extent: zoomExtent, timer: null,
        };
        emit("cam:visibility", { visible: false });
        captureNext();
    }
    function captureNext() {
        if (!burst) return;
        const MC = mapCapture();
        if (!MC) { finishBurst(false); return; }
        let busy = false;
        try { busy = typeof MC.busy === "function" && MC.busy(); } catch (_) {}
        if (busy) {
            if (++burst.retries > 40) { finishBurst(false); return; }
            burst.timer = setTimeout(captureNext, 150);
            return;
        }
        burst.attempt++;
        let queued = false;
        try {
            queued = MC.capture({
                name: CAPTURE_NAME_PREFIX + burst.attempt,
                x: burst.x, y: burst.y, yaw: burst.yaw,
                size: CAPTURE_SIZE, extent: burst.extent, fog: false,
            });
        } catch (e) {
            console.log("[adika713_camera] MapCapture.capture failed: " + (e && e.message || e));
        }
        if (!queued) {
            if (++burst.retries > 40) finishBurst(false);
            else burst.timer = setTimeout(captureNext, 200);
        }
    }
    function cancelBurst(message) {
        if (!burst) return;
        if (burst.timer) clearTimeout(burst.timer);
        burst = null;
        emit("cam:visibility", { visible: true });
        if (message) notify(message);
    }
    function finishBurst(ok) {
        if (!burst) return;
        const done = burst;
        if (done.timer) clearTimeout(done.timer);
        burst = null;
        emit("cam:visibility", { visible: true });
        if (done.frames.length) {
            toServer("savePhoto", {
                frames: done.frames, x: done.x, y: done.y, z: done.z,
                yaw: done.yaw, extent: done.extent,
            });
            notify("Fotó mentve! (" + done.frames.length + " képkocka – mozgó fotó)");
        } else {
            notify(ok ? "A fotó nem készült el (üres felvétel)." : "A fotó készítése nem sikerült – próbáld újra egy pillanat múlva.");
        }
    }
    Events.on("mapCaptured", (result) => {
        if (!burst || !result) return;
        if (String(result.name || "").indexOf(CAPTURE_NAME_PREFIX) !== 0) return; // e.g. academy-ui minimap
        if (result.ok) {
            const MC = mapCapture();
            let img = "";
            try { img = MC && typeof MC.lastImage === "function" ? MC.lastImage(IMAGE_CAP) : ""; } catch (_) {}
            if (img) burst.frames.push(img);
        } else {
            console.log("[adika713_camera] capture failed: " + (result.error || result.name));
        }
        if (burst.frames.length >= BURST_FRAMES || burst.attempt >= BURST_FRAMES + 2) {
            finishBurst(true);
        } else {
            burst.retries = 0;
            burst.timer = setTimeout(captureNext, 300);
        }
    });

    // -----------------------------------------------------------------------
    // Server events
    // -----------------------------------------------------------------------
    Events.on("adika713_camera:toggle", () => {
        setMode(mode === "camera" ? "off" : "camera");
    });
    Events.on("adika713_camera:galleryOpen", () => {
        setMode("gallery");
        toServer("getGallery", {});
    });
    Events.on("adika713_camera:gallery", (raw) => {
        const d = parse(raw);
        galleryPhotos = Array.isArray(d.photos) ? d.photos : [];
        emit("cam:gallery", { photos: galleryPhotos });
        emitState();
    });
    Events.on("adika713_camera:photo", (raw) => {
        const d = parse(raw);
        emit("cam:photo", { photo: d.photo || null });
    });
    Events.on("adika713_camera:saved", (raw) => {
        const d = parse(raw);
        emit("cam:saved", d);
    });
    Events.on("adika713_camera:saveFailed", () => {
        notify("A fotó mentése nem sikerült.");
    });
    Events.on("adika713_camera:deleted", (raw) => {
        emit("cam:deleted", parse(raw));
    });

    Events.on("resourceStop", (name) => {
        if (name !== RESOURCE) return;
        if (burst && burst.timer) clearTimeout(burst.timer);
        burst = null;
        mode = "off";
        if (view) {
            try { Web.focusView(view, false); } catch (_) {}
            try { Web.destroyView(view); } catch (_) {}
            view = null;
        }
    });

    try { ensureView(); } catch (_) {}
    setTimeout(() => { try { ensureView(); } catch (_) {} }, 3000);

    console.log("[adika713_camera] client ready (MapCapture: " + (mapCapture() ? "available" : "MISSING") + ").");
})();
