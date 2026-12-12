// adika713_expeditions (server): parties, lobbies, private expedition
// instances (virtual-world buckets), wave combat and loot.
//
// Standalone resource. Other resources consume this through the Framework
// exports (see docs/API.md). Player-facing text is Hungarian; code/API English.

const RESOURCE = "adika713_expeditions";
const VW_BASE = 910000;
const CONFIG = {
    allowTestCommandForAll: true, // gate /expedition test before public use
    defaultDurationSec: 900,
};

const TAG = "[adika713_expeditions]";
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
function nameOf(id) {
    const p = playerById(id);
    return p ? (p.nickname || String(id)) : String(id);
}
function healthPctOf(player) {
    try {
        let cur = null, max = null;
        if (player.stateInfo && typeof player.stateInfo.getHealth === "function") { cur = player.stateInfo.getHealth(); max = player.stateInfo.getMaxHealth(); }
        if (cur == null && Number.isFinite(Number(player.health))) cur = Number(player.health);
        if (max == null && Number.isFinite(Number(player.maxHealth))) max = Number(player.maxHealth);
        if (Number.isFinite(Number(cur)) && Number.isFinite(Number(max)) && Number(max) > 0) {
            return Math.max(0, Math.min(100, Math.round(Number(cur) / Number(max) * 100)));
        }
    } catch (_) {}
    return null;
}
function movePlayerTo(player, at, virtualWorld) {
    if (!player || !at) return false;
    try { if (typeof player.setVirtualWorld === "function") player.setVirtualWorld(virtualWorld); } catch (_) {}
    try {
        if (typeof player.teleport === "function") {
            player.teleport(at.x, at.y, at.z, { yaw: Math.round(Number(at.yaw) || 0) });
            return true;
        }
    } catch (e) { logErr("teleport failed", e); }
    try { player.position = { x: at.x, y: at.y, z: at.z }; return true; } catch (_) {}
    return false;
}

// ---------------------------------------------------------------------------
// State (declared before templates: built-in registration below already
// broadcasts the lobby list, which touches these maps)
// ---------------------------------------------------------------------------
const parties = new Map();       // partyId -> { partyId, leaderId, members[] }
const playerParty = new Map();   // accountId -> partyId
const invites = new Map();       // targetId -> Map<partyId, { fromId, fromName }>
let partySeq = 0;
const lobbies = new Map();       // lobbyId -> lobby
const partyLobby = new Map();    // partyId -> lobbyId
let lobbySeq = 0;
const instances = new Map();     // instanceId -> instance
const playerInstance = new Map();// accountId -> instanceId
let instanceSeq = 0;

// ---------------------------------------------------------------------------
// Templates
// ---------------------------------------------------------------------------
const templates = new Map();
function normalizeTemplate(def) {
    if (!def || typeof def !== "object") throw new TypeError(TAG + " template definition required");
    const id = String(def.id || "").trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9_.:-]{0,63}$/.test(id)) throw new TypeError(TAG + " template id invalid");
    const waves = (Array.isArray(def.waves) ? def.waves : []).map(w => ({
        enemyId: String((w && w.enemyId) || "Goblin_Grunt"),
        count: Math.max(1, Math.min(60, Math.round(Number(w && w.count) || 1))),
        spawnRadius: Math.max(200, Number(w && w.spawnRadius) || 1200),
        maxHealth: Number.isFinite(Number(w && w.maxHealth)) ? Number(w.maxHealth) : null,
        scale: Number.isFinite(Number(w && w.scale)) ? Number(w.scale) : null,
    })).filter(w => w.count > 0);
    if (!waves.length) throw new TypeError(TAG + " template needs at least one wave");
    const numOr = (v, d) => Number.isFinite(Number(v)) ? Number(v) : d;
    const coords = (c) => (c && Number.isFinite(Number(c.x)) && Number.isFinite(Number(c.y)) && Number.isFinite(Number(c.z)))
        ? { x: Number(c.x), y: Number(c.y), z: Number(c.z), yaw: Number(c.yaw) || 0 } : null;
    return {
        id,
        name: String(def.name || id),
        description: String(def.description || ""),
        minPlayers: Math.max(1, Math.round(numOr(def.minPlayers, 1))),
        maxPlayers: Math.max(1, Math.round(numOr(def.maxPlayers, 4))),
        durationSec: Math.max(30, Math.round(numOr(def.durationSec, CONFIG.defaultDurationSec))),
        entryCoords: coords(def.entryCoords),
        exitCoords: coords(def.exitCoords),
        waves,
        lootTable: (Array.isArray(def.lootTable) ? def.lootTable : []).map(l => ({
            item: String((l && l.item) || ""),
            amount: Math.max(1, Math.round(Number(l && l.amount) || 1)),
            chance: Math.min(1, Math.max(0, Number.isFinite(Number(l && l.chance)) ? Number(l.chance) : 1)),
        })).filter(l => l.item),
        xp: Math.max(0, Math.round(numOr(def.xp, 0))),
    };
}
function RegisterExpeditionTemplate(def) {
    const t = normalizeTemplate(def);
    templates.set(t.id, t);
    broadcastLobbies();
    return templateView(t);
}
function templateView(t) {
    return {
        id: t.id, name: t.name, description: t.description,
        minPlayers: t.minPlayers, maxPlayers: t.maxPlayers,
        durationSec: t.durationSec, waveCount: t.waves.length,
    };
}
function ListTemplates() { return [...templates.values()].map(templateView); }

RegisterExpeditionTemplate({
    id: "training_ground",
    name: "Kiképzőpálya",
    description: "Rövid gyakorlóexpedíció goblinokkal. Szólóban is teljesíthető.",
    minPlayers: 1, maxPlayers: 4, durationSec: 900, xp: 50,
    entryCoords: null, exitCoords: null,
    waves: [
        { enemyId: "Goblin_Grunt", count: 3, spawnRadius: 1000 },
        { enemyId: "Goblin_Grunt", count: 5, spawnRadius: 1400 },
    ],
    lootTable: [{ item: "health_potion", amount: 1, chance: 1 }],
});
RegisterExpeditionTemplate({
    id: "forbidden_forest",
    name: "Tiltott Rengeteg",
    description: "Hosszabb erdei expedíció nagyobb hullámokkal.",
    minPlayers: 2, maxPlayers: 6, durationSec: 1500, xp: 150,
    entryCoords: null, exitCoords: null,
    waves: [
        { enemyId: "Goblin_Grunt", count: 6, spawnRadius: 1400 },
        { enemyId: "Goblin_Grunt", count: 8, spawnRadius: 1800, scale: 1.15 },
    ],
    lootTable: [
        { item: "health_potion", amount: 2, chance: 0.8 },
        { item: "mana_potion", amount: 1, chance: 0.5 },
    ],
});

// ---------------------------------------------------------------------------
// Parties
// ---------------------------------------------------------------------------
// (parties/playerParty/invites state is declared at the top of the file)

function partyOf(playerId) {
    const pid = playerParty.get(Number(playerId));
    return pid ? parties.get(pid) || null : null;
}
function createPartyRecord(leaderId) {
    const party = { partyId: "party-" + (++partySeq), leaderId: Number(leaderId), members: [Number(leaderId)] };
    parties.set(party.partyId, party);
    playerParty.set(Number(leaderId), party.partyId);
    return party;
}
function ensureParty(player) {
    return partyOf(player.id) || createPartyRecord(player.id);
}
function partyView(party, selfId) {
    if (!party) return null;
    return {
        partyId: party.partyId,
        leaderId: party.leaderId,
        selfId: selfId !== undefined ? Number(selfId) : undefined,
        members: party.members.map(id => ({
            id, name: nameOf(id), isLeader: id === party.leaderId,
            online: !!playerById(id),
            healthPct: playerById(id) ? healthPctOf(playerById(id)) : null,
        })),
    };
}
function sendParty(party) {
    if (!party) return;
    for (const id of party.members) {
        const p = playerById(id);
        if (p) send(p, "adika713_expeditions:party", { party: partyView(party, id) });
    }
}
function removeFromParty(playerId, opts) {
    const id = Number(playerId);
    const party = partyOf(id);
    if (!party) return null;
    if (playerInstance.has(id) && (!opts || !opts.force)) {
        const p = playerById(id);
        if (p) say(p, "Előbb lépj ki az expedícióból: /expedition abort");
        return party;
    }
    party.members = party.members.filter(m => m !== id);
    playerParty.delete(id);
    const mine = invites.get(id);
    if (mine) { mine.delete(party.partyId); if (!mine.size) invites.delete(id); }
    if (!party.members.length) {
        closeLobbyForParty(party.partyId, true);
        parties.delete(party.partyId);
        return null;
    }
    if (party.leaderId === id) party.leaderId = party.members[0];
    return party;
}
function afterPartyChange(party) {
    sendParty(party);
    broadcastLobbies();
}
function CreateParty(playerId) {
    const p = playerById(playerId);
    if (!p) return null;
    const party = ensureParty(p);
    sendParty(party);
    return partyView(party);
}
function InviteToParty(partyId, targetAccountId) {
    const party = parties.get(String(partyId));
    const target = playerById(targetAccountId);
    if (!party || !target) return false;
    const tid = Number(target.id);
    if (party.members.includes(tid)) return false;
    let box = invites.get(tid);
    if (!box) { box = new Map(); invites.set(tid, box); }
    const from = playerById(party.leaderId);
    box.set(party.partyId, { fromId: party.leaderId, fromName: from ? (from.nickname || String(party.leaderId)) : String(party.leaderId) });
    send(target, "adika713_expeditions:invite", {
        partyId: party.partyId,
        fromId: party.leaderId,
        fromName: nameOf(party.leaderId),
    });
    if (from) say(from, "Meghívó elküldve: " + (target.nickname || tid));
    return true;
}
function AcceptInvite(partyId, playerId) {
    const id = Number(playerId);
    const box = invites.get(id);
    if (!box || !box.has(String(partyId))) return false;
    const party = parties.get(String(partyId));
    if (!party) return false;
    const lobby = lobbyForParty(party.partyId);
    if (lobby && lobby.state === "open") {
        const t = templates.get(lobby.templateId);
        if (t && party.members.length >= t.maxPlayers) { say(playerById(id), "A csapat már tele van."); return false; }
    }
    removeFromParty(id, { force: false });
    if (!party.members.includes(id)) party.members.push(id);
    playerParty.set(id, party.partyId);
    invites.delete(id);
    afterPartyChange(party);
    const p = playerById(id);
    if (p) say(p, "Csatlakoztál a csapathoz.");
    return true;
}
function DeclineInvite(partyId, playerId) {
    const box = invites.get(Number(playerId));
    if (!box) return false;
    const ok = box.delete(String(partyId));
    if (!box.size) invites.delete(Number(playerId));
    return ok;
}
function LeaveParty(playerId) {
    const party = removeFromParty(playerId, { force: false });
    const p = playerById(playerId);
    if (p) send(p, "adika713_expeditions:party", { party: null });
    if (party) afterPartyChange(party);
    else broadcastLobbies();
    return true;
}
function KickFromParty(partyId, targetAccountId) {
    const party = parties.get(String(partyId));
    if (!party) return false;
    const tid = Number(targetAccountId);
    if (tid === party.leaderId || !party.members.includes(tid)) return false;
    const target = playerById(tid);
    removeFromParty(tid, { force: true });
    if (target) { send(target, "adika713_expeditions:party", { party: null }); say(target, "Kirúgtak a csapatból."); }
    afterPartyChange(party);
    return true;
}
function GetParty(playerId) {
    const party = partyOf(playerId);
    return party ? partyView(party) : null;
}

// ---------------------------------------------------------------------------
// Lobbies
// ---------------------------------------------------------------------------
// (lobbies/partyLobby state is declared at the top of the file)

function lobbyForParty(partyId) {
    const lid = partyLobby.get(String(partyId));
    return lid ? lobbies.get(lid) || null : null;
}
function lobbyView(lobby) {
    const t = templates.get(lobby.templateId);
    const party = parties.get(lobby.partyId);
    return {
        lobbyId: lobby.lobbyId,
        templateId: lobby.templateId,
        templateName: t ? t.name : lobby.templateId,
        leaderId: lobby.leaderId,
        leaderName: nameOf(lobby.leaderId),
        partyId: lobby.partyId,
        players: party ? party.members.length : 0,
        maxPlayers: t ? t.maxPlayers : 0,
        minPlayers: t ? t.minPlayers : 0,
        state: lobby.state,
    };
}
function broadcastLobbies() {
    const payload = {
        lobbies: [...lobbies.values()].filter(l => l.state === "open").map(lobbyView),
        templates: ListTemplates(),
    };
    for (const p of allPlayers()) send(p, "adika713_expeditions:lobbies", payload);
}
function CreateLobby(playerId, templateId) {
    const p = playerById(playerId);
    const t = templates.get(String(templateId || ""));
    if (!p || !t) return null;
    if (playerInstance.has(Number(playerId))) { say(p, "Expedíció közben nem hozhatsz létre lobbist."); return null; }
    const party = ensureParty(p);
    if (party.leaderId !== Number(playerId)) { say(p, "Csak a csapatvezető hozhat létre lobbist."); return null; }
    closeLobbyForParty(party.partyId, true);
    const lobby = {
        lobbyId: "lobby-" + (++lobbySeq),
        templateId: t.id,
        partyId: party.partyId,
        leaderId: Number(playerId),
        createdAt: Date.now(),
        state: "open",
    };
    lobbies.set(lobby.lobbyId, lobby);
    partyLobby.set(party.partyId, lobby.lobbyId);
    broadcastLobbies();
    sendOpen(p);
    say(p, "Lobby létrehozva: " + t.name + ". Indítás: /expedition start");
    return lobbyView(lobby);
}
function JoinLobby(lobbyId, playerId) {
    const p = playerById(playerId);
    const lobby = lobbies.get(String(lobbyId));
    if (!p || !lobby || lobby.state !== "open") return false;
    const party = parties.get(lobby.partyId);
    if (!party) return false;
    const t = templates.get(lobby.templateId);
    if (t && !party.members.includes(Number(playerId)) && party.members.length >= t.maxPlayers) {
        say(p, "A lobby már tele van."); return false;
    }
    if (!party.members.includes(Number(playerId))) {
        removeFromParty(Number(playerId), { force: false });
        party.members.push(Number(playerId));
        playerParty.set(Number(playerId), party.partyId);
    }
    afterPartyChange(party);
    sendOpen(p);
    say(p, "Csatlakoztál a lobbyhoz: " + (t ? t.name : lobby.templateId));
    return true;
}
function closeLobbyForParty(partyId, silent) {
    const lid = partyLobby.get(String(partyId));
    if (!lid) return false;
    partyLobby.delete(String(partyId));
    const lobby = lobbies.get(lid);
    if (lobby) lobbies.delete(lid);
    if (!silent) broadcastLobbies();
    return true;
}
function CloseLobby(lobbyId, byPlayerId) {
    const lobby = lobbies.get(String(lobbyId));
    if (!lobby) return false;
    if (byPlayerId !== undefined && Number(byPlayerId) !== lobby.leaderId) return false;
    closeLobbyForParty(lobby.partyId, false);
    return true;
}

// ---------------------------------------------------------------------------
// Instances (private virtual-world buckets + waves)
// ---------------------------------------------------------------------------
// (instances/playerInstance state is declared at the top of the file)

function snapshotPos(player) {
    const p = player.position || { x: 0, y: 0, z: 0 };
    let map = null;
    try { const loc = player.location && player.location(); map = loc && loc.areaId ? loc.areaId : null; } catch (_) {}
    return { x: Number(p.x) || 0, y: Number(p.y) || 0, z: Number(p.z) || 0, yaw: Number(player.yaw) || 0, map, virtualWorld: Number(player.virtualWorld) || 0 };
}
function hudView(inst) {
    const t = templates.get(inst.templateId);
    return {
        instanceId: inst.instanceId,
        templateId: inst.templateId,
        templateName: t ? t.name : inst.templateId,
        state: inst.state,
        wave: inst.currentWave + 1,
        totalWaves: t ? t.waves.length : 0,
        remaining: inst.alive.size,
        kills: inst.kills,
        endsInSec: Math.max(0, Math.round((inst.endsAt - Date.now()) / 1000)),
    };
}
function sendHud(inst) {
    const view = hudView(inst);
    for (const id of inst.partyMembers) {
        const p = playerById(id);
        if (p) send(p, "adika713_expeditions:hud", { hud: view });
    }
}
function spawnWave(inst) {
    const t = templates.get(inst.templateId);
    const wave = t.waves[inst.currentWave];
    if (!wave) return 0;
    const leader = playerById(inst.leaderId);
    let spawned = 0;
    for (let i = 0; i < wave.count; i++) {
        const ang = (i / wave.count) * Math.PI * 2;
        const at = {
            x: inst.entry.x + Math.cos(ang) * wave.spawnRadius,
            y: inst.entry.y + Math.sin(ang) * wave.spawnRadius,
            z: inst.entry.z,
            yaw: Math.round(Math.atan2(inst.entry.y - (inst.entry.y + Math.sin(ang) * wave.spawnRadius), inst.entry.x - (inst.entry.x + Math.cos(ang) * wave.spawnRadius)) * 180 / Math.PI) + 90,
        };
        let npc = null;
        try {
            npc = NPC.create(wave.enemyId, {
                x: at.x, y: at.y, z: at.z, yaw: at.yaw,
                disposition: "hostile",
                preferredOwnerId: leader ? inst.leaderId : undefined,
            });
        } catch (e) { logErr("NPC.create failed (" + wave.enemyId + ")", e); }
        if (!npc) continue;
        try { if (wave.maxHealth) npc.setMaxHealth(wave.maxHealth); } catch (_) {}
        try { if (wave.scale) npc.setScale(wave.scale); } catch (_) {}
        inst.alive.add(npc);
        spawned++;
    }
    return spawned;
}
function StartExpedition(lobbyId, byPlayerId) {
    const lobby = lobbies.get(String(lobbyId));
    if (!lobby || lobby.state !== "open") return null;
    if (byPlayerId !== undefined && Number(byPlayerId) !== lobby.leaderId) return null;
    const t = templates.get(lobby.templateId);
    const party = parties.get(lobby.partyId);
    if (!t || !party) return null;
    const online = party.members.filter(id => playerById(id));
    if (online.length < t.minPlayers || online.length > t.maxPlayers) {
        const leader = playerById(lobby.leaderId);
        if (leader) say(leader, "A csapathoz minimum " + t.minPlayers + ", maximum " + t.maxPlayers + " játékos kell (jelenleg " + online.length + ").");
        return null;
    }
    const leader = playerById(lobby.leaderId);
    if (!leader) return null;
    const entry = t.entryCoords ? { ...t.entryCoords } : snapshotPos(leader);
    const inst = {
        instanceId: "instance-" + (++instanceSeq),
        templateId: t.id,
        lobbyId: lobby.lobbyId,
        leaderId: lobby.leaderId,
        partyMembers: [...online],
        state: "active",
        virtualWorld: VW_BASE + instanceSeq,
        entry: { x: entry.x, y: entry.y, z: entry.z, yaw: entry.yaw || 0 },
        returnPos: new Map(),
        alive: new Set(),
        currentWave: 0,
        kills: 0,
        startTime: Date.now(),
        endsAt: Date.now() + t.durationSec * 1000,
    };
    lobby.state = "running";
    instances.set(inst.instanceId, inst);
    for (const id of inst.partyMembers) {
        const p = playerById(id);
        if (!p) continue;
        inst.returnPos.set(id, snapshotPos(p));
        playerInstance.set(id, inst.instanceId);
        movePlayerTo(p, inst.entry, inst.virtualWorld);
        say(p, "Expedíció indul: " + t.name + " (1/" + t.waves.length + " hullám)");
    }
    const spawned = spawnWave(inst);
    if (!spawned) {
        failInstance(inst, "Nem sikerült ellenséget létrehozni (rossz enemyId a sablonban?).");
        return null;
    }
    sendHud(inst);
    broadcastLobbies();
    return inst.instanceId;
}
function advanceWave(inst) {
    const t = templates.get(inst.templateId);
    if (inst.currentWave + 1 >= t.waves.length) { completeInstance(inst); return; }
    inst.currentWave++;
    const spawned = spawnWave(inst);
    for (const id of inst.partyMembers) {
        const p = playerById(id);
        if (p) say(p, "Hullám " + (inst.currentWave + 1) + "/" + t.waves.length + " indul!");
    }
    if (!spawned) failInstance(inst, "A hullám ellenségei nem jelentek meg.");
    sendHud(inst);
}
function inventoryApi() {
    try { return Imports.get("hmp-inventory"); } catch (_) { return null; }
}
async function grantRewards(inst) {
    const t = templates.get(inst.templateId);
    const inv = inventoryApi();
    let prog = null;
    try { const all = Imports.get("hmp-progression"); prog = all && all.progression; } catch (_) {}
    for (const id of inst.partyMembers) {
        const p = playerById(id);
        if (!p) continue;
        const given = [];
        for (const loot of t.lootTable) {
            if (Math.random() > loot.chance) continue;
            let ok = false;
            try {
                if (inv && inv.items && typeof inv.items.add === "function") {
                    await inv.items.add(p, loot.item, loot.amount);
                    ok = true;
                }
            } catch (e) { logErr("loot grant failed (" + loot.item + ")", e); }
            if (ok) given.push(loot.item + " x" + loot.amount);
            else logErr("loot unavailable for " + loot.item + " (hmp-inventory missing or item unknown)");
        }
        if (t.xp > 0 && prog) {
            for (const fn of ["addXp", "awardXp", "addExperience", "gainXp"]) {
                if (typeof prog[fn] === "function") { try { prog[fn](p, t.xp); } catch (_) {} break; }
            }
        }
        say(p, "Jutalom: " + (given.length ? given.join(", ") : "nincs tárgy") + (t.xp ? " + " + t.xp + " XP" : ""));
    }
}
function cleanupInstance(inst) {
    for (const npc of [...inst.alive]) {
        try { npc.destroy(); } catch (_) { try { npc.kill(); } catch (_) {} }
    }
    inst.alive.clear();
    const t = templates.get(inst.templateId);
    for (const id of [...inst.partyMembers]) {
        const p = playerById(id);
        playerInstance.delete(id);
        if (!p) continue;
        const back = (t && t.exitCoords) || inst.returnPos.get(id);
        if (back) movePlayerTo(p, back, back.virtualWorld !== undefined ? back.virtualWorld : 0);
        send(p, "adika713_expeditions:hud", { hud: null });
        sendOpen(p);
    }
    closeLobbyForParty(inst && inst.lobbyId ? (lobbies.get(inst.lobbyId) || {}).partyId : null, true);
    instances.delete(inst.instanceId);
    broadcastLobbies();
}
function completeInstance(inst) {
    if (inst.state !== "active") return;
    inst.state = "completed";
    for (const id of inst.partyMembers) {
        const p = playerById(id);
        if (p) say(p, "Expedíció teljesítve: " + inst.templateId + " (" + inst.kills + " legyőzött ellenség)");
    }
    grantRewards(inst).catch(e => logErr("reward distribution failed", e));
    cleanupInstance(inst);
}
function failInstance(inst, reasonHu) {
    if (inst.state !== "active") return;
    inst.state = "failed";
    for (const id of inst.partyMembers) {
        const p = playerById(id);
        if (p) say(p, "Expedíció sikertelen: " + reasonHu);
    }
    logErr("instance " + inst.instanceId + " failed: " + reasonHu);
    cleanupInstance(inst);
}
function CompleteExpedition(instanceId) {
    const inst = instances.get(String(instanceId));
    if (!inst) return false;
    completeInstance(inst);
    return true;
}
function memberExit(inst, playerId) {
    const id = Number(playerId);
    const p = playerById(id);
    const back = inst.returnPos.get(id);
    playerInstance.delete(id);
    inst.partyMembers = inst.partyMembers.filter(m => m !== id);
    if (p) {
        if (back) movePlayerTo(p, back, back.virtualWorld !== undefined ? back.virtualWorld : 0);
        send(p, "adika713_expeditions:hud", { hud: null });
        sendOpen(p);
    }
    if (!inst.partyMembers.length && inst.state === "active") {
        inst.state = "failed";
        cleanupInstance(inst);
        return true;
    }
    sendHud(inst);
    return true;
}
function AbortExpedition(instanceId, playerId) {
    let inst = instanceId ? instances.get(String(instanceId)) : null;
    if (!inst && playerId !== undefined) {
        const iid = playerInstance.get(Number(playerId));
        inst = iid ? instances.get(iid) : null;
    }
    if (!inst) return false;
    const who = playerId !== undefined ? Number(playerId) : inst.leaderId;
    return memberExit(inst, who);
}
try {
    Events.on("npcDied", (...args) => {
        const npc = args.find(a => a && typeof a === "object" && "enemyId" in a) || args[0];
        if (!npc) return;
        for (const inst of instances.values()) {
            if (inst.state !== "active") continue;
            if (inst.alive.has(npc)) {
                inst.alive.delete(npc);
                inst.kills++;
                if (!inst.alive.size) advanceWave(inst);
                else sendHud(inst);
                return;
            }
        }
    });
} catch (e) { logErr("npcDied listener failed", e); }

// 1 s sweep: prune missed deaths, enforce timers, refresh HUDs. Cheap:
// instances are few and alive sets small.
setInterval(() => {
    for (const inst of [...instances.values()]) {
        if (inst.state !== "active") continue;
        let pruned = false;
        for (const npc of [...inst.alive]) {
            try { if (npc.alive === false) { inst.alive.delete(npc); inst.kills++; pruned = true; } } catch (_) {}
        }
        if (!inst.alive.size) { advanceWave(inst); continue; }
        if (Date.now() >= inst.endsAt) { failInstance(inst, "lejárt az idő."); continue; }
        if (!inst.partyMembers.some(id => playerById(id))) { failInstance(inst, "minden játékos távozott."); continue; }
        sendHud(inst);
    }
}, 1000);

// ---------------------------------------------------------------------------
// Client events + commands
// ---------------------------------------------------------------------------
function sendOpen(player) {
    if (!player) return;
    const party = partyOf(player.id);
    const lobby = party ? lobbyForParty(party.partyId) : null;
    const myInvites = invites.get(Number(player.id));
    send(player, "adika713_expeditions:open", {
        selfId: Number(player.id),
        templates: ListTemplates(),
        lobbies: [...lobbies.values()].filter(l => l.state === "open").map(lobbyView),
        party: party ? partyView(party, player.id) : null,
        myLobby: lobby ? lobbyView(lobby) : null,
        invites: myInvites ? [...myInvites.entries()].map(([partyId, inv]) => ({ partyId, fromId: inv.fromId, fromName: inv.fromName })) : [],
        instance: (() => { const iid = playerInstance.get(Number(player.id)); const inst = iid ? instances.get(iid) : null; return inst ? hudView(inst) : null; })(),
    });
}
function onClientAction(action, handler) {
    try {
        Events.onClient("adika713_expeditions:client:" + action, (player, raw) => {
            try { handler(player, parsePayload(raw)); } catch (e) { logErr("client action " + action + " failed", e); }
        });
    } catch (e) { logErr("register client action " + action + " failed", e); }
}
onClientAction("open", (player) => sendOpen(player));
onClientAction("createLobby", (player, d) => CreateLobby(player.id, d.templateId));
onClientAction("joinLobby", (player, d) => JoinLobby(d.lobbyId, player.id));
onClientAction("closeLobby", (player, d) => { const lobby = lobbyForParty((partyOf(player.id) || {}).partyId); if (lobby) CloseLobby(lobby.lobbyId, player.id); });
onClientAction("startLobby", (player) => {
    const lobby = lobbyForParty((partyOf(player.id) || {}).partyId);
    if (lobby) StartExpedition(lobby.lobbyId, player.id);
});
onClientAction("invite", (player, d) => {
    const party = ensureParty(player);
    if (party.leaderId !== Number(player.id)) { say(player, "Csak a csapatvezető hívhat meg játékost."); return; }
    if (!InviteToParty(party.partyId, d.targetId)) say(player, "Nem találom ezt a játékost (online kell lennie), vagy már a csapatban van.");
});
onClientAction("acceptInvite", (player, d) => AcceptInvite(d.partyId, player.id));
onClientAction("declineInvite", (player, d) => DeclineInvite(d.partyId, player.id));
onClientAction("leaveParty", (player) => LeaveParty(player.id));
onClientAction("kick", (player, d) => {
    const party = partyOf(player.id);
    if (!party || party.leaderId !== Number(player.id)) { say(player, "Csak a csapatvezető rúghat ki játékost."); return; }
    KickFromParty(party.partyId, d.targetId);
});
onClientAction("abort", (player) => AbortExpedition(null, player.id));

try {
    Events.on("playerDisconnect", (player) => {
        try {
            const id = Number(player.id);
            const iid = playerInstance.get(id);
            if (iid) {
                const inst = instances.get(iid);
                if (inst) { playerInstance.delete(id); inst.partyMembers = inst.partyMembers.filter(m => m !== id); }
            }
            const party = removeFromParty(id, { force: true });
            if (party) afterPartyChange(party);
        } catch (_) {}
    });
} catch (_) {}

Events.on("chatCommand", (player, message, command) => {
    const cmd = String(command || "").toLowerCase();
    if (cmd !== "expedition" && cmd !== "expeditions") return;
    const args = String(message || "").trim().split(/\s+/).filter(Boolean);
    if (args.length && args[0].replace(/^\//, "").toLowerCase().startsWith("expedition")) args.shift();
    const sub = String(args[0] || "open").toLowerCase();
    try {
        if (sub === "open" || sub === "") { send(player, "adika713_expeditions:toggle", { templates: ListTemplates() }); sendOpen(player); return; }
        if (sub === "test") {
            if (!CONFIG.allowTestCommandForAll) { say(player, "A tesztparancs ki van kapcsolva ezen a szerveren."); return; }
            const existing = partyOf(player.id);
            if (existing && existing.members.length > 1) { say(player, "A szóló teszt csak egyedül érhető el. Lépj ki a csapatból: /expedition leave"); return; }
            const lobby = CreateLobby(player.id, "training_ground");
            if (!lobby) return;
            const iid = StartExpedition(lobby.lobbyId, player.id);
            if (iid) say(player, "Szóló teszt expedíció elindult: Kiképzőpálya (2 hullám).");
            return;
        }
        if (sub === "invite") {
            const party = ensureParty(player);
            if (party.leaderId !== Number(player.id)) { say(player, "Csak a csapatvezető hívhat meg játékost."); return; }
            if (!args[1] || !InviteToParty(party.partyId, args[1])) say(player, "Használat: /expedition invite <játékos ID> (a játékos legyen online).");
            return;
        }
        if (sub === "start") {
            const lobby = lobbyForParty((partyOf(player.id) || {}).partyId);
            if (lobby) StartExpedition(lobby.lobbyId, player.id);
            else say(player, "Nincs lobbyd. Hozz létre egyet: /expedition");
            return;
        }
        if (sub === "leave") { LeaveParty(player.id); say(player, "Kiléptél a csapatból."); return; }
        if (sub === "abort") { if (AbortExpedition(null, player.id)) say(player, "Kiléptél az expedícióból."); else say(player, "Nem vagy expedícióban."); return; }
        if (sub === "templates") { say(player, "Sablonok: " + ListTemplates().map(t => t.id + " (" + t.name + ")").join(", ")); return; }
        say(player, "Használat: /expedition [test|invite <id>|start|leave|abort|templates]");
    } catch (e) {
        say(player, "Hiba: " + (e && e.message || e));
    }
});

try {
    Events.on("resourceStop", (name) => {
        if (name !== RESOURCE) return;
        for (const inst of [...instances.values()]) {
            inst.state = "failed";
            try { cleanupInstance(inst); } catch (_) {}
        }
        instances.clear();
        playerInstance.clear();
    });
} catch (_) {}

// ---------------------------------------------------------------------------
// Exports
// ---------------------------------------------------------------------------
const api = {
    CreateParty, InviteToParty, AcceptInvite, DeclineInvite, LeaveParty,
    KickFromParty, GetParty, CreateLobby, JoinLobby, CloseLobby,
    StartExpedition, CompleteExpedition, AbortExpedition,
    RegisterExpeditionTemplate, ListTemplates,
    createParty: CreateParty, inviteToParty: InviteToParty,
    acceptInvite: AcceptInvite, declineInvite: DeclineInvite,
    leaveParty: LeaveParty, kickFromParty: KickFromParty, getParty: GetParty,
    createLobby: CreateLobby, joinLobby: JoinLobby, closeLobby: CloseLobby,
    startExpedition: StartExpedition, completeExpedition: CompleteExpedition,
    abortExpedition: AbortExpedition,
    registerExpeditionTemplate: RegisterExpeditionTemplate, listTemplates: ListTemplates,
};
try { for (const [name, value] of Object.entries(api)) Exports.register(name, value); }
catch (e) { logErr("export registration failed", e); }

console.log(TAG + " ready (" + templates.size + " templates).");
