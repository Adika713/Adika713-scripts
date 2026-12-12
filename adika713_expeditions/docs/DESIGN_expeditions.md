# DESIGN — adika713_expeditions (v1.0.0)

Standalone, multiplayer-ready expedition/dungeon system for ArcaneMP 1.18.0
(HMP Foundations 0.13.0 optional — inventory/XP adapters are feature-detected).
Player-facing text is Hungarian; code and API are English. Author: Adika713.

## 1. Data model (all in-memory, server-side)

```
ExpeditionTemplate {
  id: string,                  // "training_ground"
  name: string,                // display name (Hungarian)
  description: string,
  minPlayers: number,          // >= 1 (solo testing supported)
  maxPlayers: number,
  durationSec: number,         // instance time limit; expiry = failed
  entryCoords: {x,y,z,yaw?} | null,  // null = leader's position at start (test template)
  exitCoords:  {x,y,z,yaw?} | null,  // null = each member's saved return position
  waves: WaveDef[],            // ordered
  lootTable: LootDef[],        // rolled per member on completion
}
WaveDef  { enemyId: string, count: number, spawnRadius?: cm, maxHealth?: number, scale?: number }
LootDef  { item: string, amount?: number, chance?: 0..1 }

Party {
  partyId: string,             // "party-<n>"
  leaderId: number,            // account id (player.id)
  members: number[],           // account ids, leader first
}

Lobby {
  lobbyId: string,             // "lobby-<n>"
  templateId: string,
  partyId: string,             // the leader party IS the lobby roster
  leaderId: number,
  createdAt: number,
  state: "open" | "running" | "closed",
}
Joining a lobby = joining the leader's party (a player leaves any current
party first). Lobby current/max players = party size / template.maxPlayers.

Instance {
  instanceId: string,          // "instance-<n>"
  templateId: string,
  lobbyId: string,
  leaderId: number,
  partyMembers: number[],      // snapshot at start
  state: "active" | "completed" | "failed",
  virtualWorld: number,        // private bucket (910000+n)
  entry: {x,y,z},              // resolved entry point
  returnPos: Map<playerId, {x,y,z,yaw,virtualWorld}>,
  alive: Set<NPC>,             // live enemy handles of the current wave
  currentWave: number,         // 0-based
  kills: number,
  startTime: number,
  endsAt: number,              // startTime + durationSec*1000
}
```

## 2. Server logic

- **Parties** (`Events.onClient` + exports): create (auto when first lobby /
  invite happens), invite by account id (target must be online; invite
  recorded per target and pushed to their client), accept (leaves current
  party, joins), decline, leave (leader passes to next member, empty party
  dissolved, its lobby closed), kick (leader only).
- **Lobbies**: one open lobby per party. Create (party leader, template
  exists, party size within [min,max] checked at start), list broadcast
  (`adika713_expeditions:lobbies` full list to all online players on every
  change — lobbies are few, lists tiny), join (above), close (leader).
- **Instances**: on start, allocate a fresh **virtual-world bucket**
  (`player.setVirtualWorld(n)` — the same isolation mechanism
  academy-sorting / academy-characters creator worlds use), save return
  positions, move members to the entry point inside the bucket, spawn wave 1
  with `NPC.create(enemyId, {x,y,z,yaw,disposition:"hostile",
  preferredOwnerId: leaderId})` — `preferredOwnerId` starts the NPC in the
  leader's virtual world and map, so bucket NPCs are only visible/fightable
  inside the instance. Waves spawn on a ring around the entry point.
- **Wave tracking**: `npcDied` event removes the handle from the instance
  alive set; a 1 s sweep also prunes `alive === false` handles (missed-event
  safety) and updates the expedition HUD. Wave clear → next wave or
  completion. Timer expiry → failed. Disconnect of all members → instance
  cleaned up on next sweep.
- **Rewards**: on completion, per member roll `lootTable` (chance roll),
  grant via `hmp-inventory` `items.add(player, item, amount)` when present;
  optional `xp` field on the template routed to feature-detected
  `hmp-progression` calls. Failures are logged + reported in chat, never
  fatal. Everyone is teleported back (exit coords or saved return position,
  virtual world restored) and remaining NPCs are despawned (`destroy()`).
- **Safety**: `/expedition abort` force-exits the caller's instance;
  resource stop despawns everything and returns members. No per-frame loops:
  one 1 s sweep for all instances.

## 3. Client + UI

One full-screen `WebView` (`client/ui/index.html`), pointer-events off except
panels. Dark-fantasy theme: near-black background, gold `#d4af37` accents,
Georgia/serif headings.

- **Lobby Browser** (main window): template picker + Create Lobby, lobby
  rows (expedition, leader, players x/y, Join), own lobby controls (Start /
  Close), close button.
- **Party Panel** (right edge, visible with a party): members with leader
  marker and health (server-reported when available, else "—"), Invite-by-ID
  input + button (leader), Leave, per-member Kick (leader).
- **Expedition HUD** (top centre, in-instance): expedition name, wave x/y,
  enemies remaining, countdown.
- **Invite Modal**: shown (UI auto-opens) on incoming invite with
  Accept/Decline.

UI → client is one `exp:action` channel; client maps actions to
`Events.emitServer("adika713_expeditions:client:<action>", …)`. Server →
client events: `open`, `lobbies`, `party`, `invite`, `hud`, `notice`.
`/expedition` toggles the browser; `/expedition test` runs a solo instance
at the caller's position; `/expedition invite <id>` quick-invites.

## 4. Known limitations (documented honestly)

- Party health of *other* members depends on server-side player reads; when
  unavailable the panel shows "—" (own-client health is exact only for self).
- In-memory only: restarts drop parties/lobbies/instances (members are
  returned on resource stop; a hard crash may leave players in their bucket
  until re-login resets virtual world).
- Enemy ids must be real game enemy ids / mod short names
  (`NPC.create` returns a never-appearing NPC for misspellings); waves that
  spawn zero enemies fail the instance with a chat explanation.
- Loot needs the `hmp-inventory` item catalog on the target server; item
  names in templates must exist there or grants log failures.
