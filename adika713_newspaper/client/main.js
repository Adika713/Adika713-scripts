// adika713_newspaper (client): The Daily Prophet — parchment newspaper view.
// Read mode cycles each article's embedded burst frames (moving photo);
// write mode (journalists) publishes title/body + an optional own-gallery
// photo. One WebView; UI actions arrive on the single "np:action" channel.

(function () {
    const RESOURCE = "adika713_newspaper";
    const URL = "fw://resources/adika713_newspaper/client/ui/index.html";

    const parse = (raw) => {
        if (raw && typeof raw === "object") return raw;
        try { return JSON.parse(String(raw || "{}")) || {}; } catch (_) { return {}; }
    };

    let view = null;
    let open = false;
    let pendingMode = "read";

    function ensureView() {
        if (view !== null) return view;
        try {
            view = Web.createView(URL, { width: 0, height: 0, x: 0, y: 0, zIndex: 275, visible: true, focus: false });
        } catch (e) {
            console.log("[adika713_newspaper] Web.createView failed: " + (e && e.message || e));
            return null;
        }
        if (!view) return null;
        Web.on(view, "np:action", (raw) => {
            const d = parse(raw);
            const action = String(d.action || "");
            if (action === "ready") { toServer("open", { mode: pendingMode }); return; }
            if (action === "close") { setOpen(false); return; }
            if (action === "publish") { toServer("publish", d); return; }
            if (action === "refresh") { toServer("open", { mode: d.mode || "read" }); return; }
        });
        return view;
    }
    function toServer(action, data) {
        try { Events.emitServer("adika713_newspaper:client:" + action, JSON.stringify(data || {})); }
        catch (e) { console.log("[adika713_newspaper] emitServer " + action + " failed: " + (e && e.message || e)); }
    }
    function emit(event, data) {
        if (!ensureView()) return;
        try { Web.emit(view, event, data || {}); } catch (_) {}
    }
    function applyFocus() {
        if (!view) return;
        try { Web.focusView(view, open); } catch (_) {}
    }
    function setOpen(next, mode) {
        open = !!next;
        if (mode) pendingMode = mode;
        emit("np:visibility", { visible: open, mode: pendingMode });
        applyFocus();
        if (open) toServer("open", { mode: pendingMode });
    }

    Events.on("adika713_newspaper:toggle", (raw) => {
        const d = parse(raw);
        setOpen(!open, d.mode || "read");
    });
    Events.on("adika713_newspaper:open", (raw) => {
        const d = parse(raw);
        d.uiOpen = open;
        emit("np:open", d);
    });
    Events.on("adika713_newspaper:articles", (raw) => emit("np:articles", parse(raw)));
    Events.on("adika713_newspaper:published", (raw) => emit("np:published", parse(raw)));

    Events.on("resourceStop", (name) => {
        if (name !== RESOURCE) return;
        open = false;
        if (view) {
            try { Web.focusView(view, false); } catch (_) {}
            try { Web.destroyView(view); } catch (_) {}
            view = null;
        }
    });

    try { ensureView(); } catch (_) {}
    setTimeout(() => { try { ensureView(); } catch (_) {} }, 3000);

    console.log("[adika713_newspaper] client ready.");
})();
