// adika713_expeditions (client): one full-screen WebView carrying the lobby
// browser, party panel, invite modal and expedition HUD. Server events are
// forwarded to the UI; UI actions (single "exp:action" channel) map to
// Events.emitServer("adika713_expeditions:client:<action>", payload).

(function () {
    const RESOURCE = "adika713_expeditions";
    const URL = "fw://resources/adika713_expeditions/client/ui/index.html";

    const parse = (raw) => {
        if (raw && typeof raw === "object") return raw;
        try { return JSON.parse(String(raw || "{}")) || {}; } catch (_) { return {}; }
    };

    let view = null;
    let browserOpen = false;
    let inviteActive = false;

    function ensureView() {
        if (view !== null) return view;
        try {
            view = Web.createView(URL, { width: 0, height: 0, x: 0, y: 0, zIndex: 260, visible: true, focus: false });
        } catch (e) {
            console.log("[adika713_expeditions] Web.createView failed: " + (e && e.message || e));
            return null;
        }
        if (!view) return null;

        // UI -> client -> server (single action channel).
        Web.on(view, "exp:action", (raw) => {
            const d = parse(raw);
            const action = String(d.action || "");
            if (!action) return;
            if (action === "close") { setBrowserOpen(false); return; }
            if (action === "ready") {
                toServer("open", {});
                applyFocus();
                return;
            }
            if (action === "acceptInvite" || action === "declineInvite") {
                inviteActive = false;
                if (!browserOpen) applyFocus();
            }
            toServer(action, d);
        });

        return view;
    }

    function toServer(action, data) {
        try {
            Events.emitServer("adika713_expeditions:client:" + action, JSON.stringify(data || {}));
        } catch (e) {
            console.log("[adika713_expeditions] emitServer " + action + " failed: " + (e && e.message || e));
        }
    }

    function applyFocus() {
        if (!view) return;
        try { Web.focusView(view, browserOpen || inviteActive); } catch (_) {}
    }

    function emit(event, data) {
        if (!ensureView()) return;
        try { Web.emit(view, event, data || {}); } catch (_) {}
    }

    function setBrowserOpen(open) {
        browserOpen = !!open;
        emit("exp:visibility", { visible: browserOpen });
        applyFocus();
        if (browserOpen) toServer("open", {});
    }

    // Server -> client events (payloads already parsed server-side to JSON).
    Events.on("adika713_expeditions:open", (raw) => {
        const d = parse(raw);
        d.browserOpen = browserOpen;
        emit("exp:open", d);
    });
    Events.on("adika713_expeditions:toggle", (raw) => {
        const d = parse(raw);
        setBrowserOpen(!browserOpen);
        if (browserOpen) emit("exp:open", Object.assign({}, d, { browserOpen: true }));
    });
    Events.on("adika713_expeditions:lobbies", (raw) => emit("exp:lobbies", parse(raw)));
    Events.on("adika713_expeditions:party", (raw) => emit("exp:party", parse(raw)));
    Events.on("adika713_expeditions:hud", (raw) => emit("exp:hud", parse(raw)));
    Events.on("adika713_expeditions:invite", (raw) => {
        inviteActive = true;
        emit("exp:invite", parse(raw));
        applyFocus();
    });
    Events.on("adika713_expeditions:notice", (raw) => emit("exp:notice", parse(raw)));

    Events.on("resourceStop", (name) => {
        if (name !== RESOURCE) return;
        browserOpen = false;
        inviteActive = false;
        if (view) {
            try { Web.focusView(view, false); } catch (_) {}
            try { Web.destroyView(view); } catch (_) {}
            view = null;
        }
    });

    // Create lazily and once eagerly so the view exists before the first
    // /expedition; failure is retried on the first server event.
    try { ensureView(); } catch (_) {}
    setTimeout(() => { try { ensureView(); } catch (_) {} }, 3000);

    console.log("[adika713_expeditions] client ready.");
})();
