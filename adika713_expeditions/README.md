# adika713_expeditions

**Standalone Expedition & Dungeon System for ArcaneMP (HogwartsMP).**

Party up, browse open lobbies, and run private wave-combat instances: each
expedition runs in its own isolated virtual world, waves of enemies spawn
around your team, and finishing every wave pays out loot and XP.

```js
const Expeditions = Imports.get("adika713_expeditions");

// Register a custom expedition template:
Expeditions.RegisterExpeditionTemplate({
  id: "forbidden_forest",
  name: "Tiltott Rengeteg",
  description: "Hosszabb erdei expedíció nagyobb hullámokkal.",
  minPlayers: 2, maxPlayers: 6, durationSec: 1500, xp: 150,
  entryCoords: { x: 401200, y: -487000, z: -84900, yaw: 90 },
  exitCoords: null,              // null = each member's saved return position
  waves: [
    { enemyId: "Goblin_Grunt", count: 6, spawnRadius: 1400 },
    { enemyId: "Goblin_Grunt", count: 8, spawnRadius: 1800, scale: 1.15 },
  ],
  lootTable: [
    { item: "health_potion", amount: 2, chance: 0.8 },
    { item: "mana_potion", amount: 1, chance: 0.5 },
  ],
});
```

- ArcaneMP **1.18.0** · **HMP Foundations 0.13.0** (optional — inventory/XP adapters are feature-detected)
- Author: **Adika713** · Licence: **MIT**
- Player-facing text is Hungarian; code and API are English.

## Features

- **Parties** — create/join a team, invite players by ID (they must be online),
  accept/decline invites from a modal, leader kick, leader succession when the
  leader leaves, leave at any time outside an instance.
- **Lobby browser** — a dark-fantasy gold-on-black UI (serif headings) listing
  every open lobby with leader, expedition and headcount; join with one click.
  Create-lobby template picker included.
- **Private instances** — starting a lobby moves the whole party into a fresh
  virtual-world bucket (`910000+n`), so instances never interfere with each
  other or the open world. Everyone is returned to where they were (or to the
  template's `exitCoords`) when the instance ends.
- **Wave combat** — enemies spawn on a ring around the entry point with
  `disposition: "hostile"`; clearing a wave spawns the next, clearing the last
  completes the expedition. A per-instance timer fails the run if time runs out.
- **Rewards** — on completion each member rolls the template's loot table
  (granted through `hmp-inventory` when present) and receives the template XP
  through `hmp-progression` when its API is detected. Missing pieces are
  logged, never fatal.
- **Expedition HUD** — top-centre overlay: expedition name, wave x/y, enemies
  remaining, kills and countdown. Party panel (right edge) shows the roster
  with leader marker and health (server-reported; "—" when unavailable).
- **Solo-testable** — `minPlayers: 1` templates work alone;
  `/expedition test` runs the built-in training ground at your feet.

## Installation

1. (Optional, for loot/XP) Make sure **HMP Foundations 0.13.0** is installed.
2. Copy the `adika713_expeditions` folder into your server's `resources/` folder:

   ```
   ArcaneMPServer/
     resources/
       adika713_expeditions/   <- this resource
   ```

3. Restart the server. ArcaneMP auto-discovers resources in `resources/` —
   **no `server.cfg` / `server.json` entries are needed**.

## Quick test

In-game:

```
/expedition
```

opens the lobby browser. For a solo smoke test at your current position:

```
/expedition test
```

This creates the built-in **Kiképzőpálya** (Training Ground) lobby, teleports
you into a private instance at your feet, spawns 3 goblins, and after the wave
is cleared spawns 5 more. Then:

```
/expedition abort   (leave the instance immediately)
/expedition leave   (leave your party)
/expedition invite <playerId>
/expedition templates
```

> ⚠️ The `test` command is open to everyone by default
> (`CONFIG.allowTestCommandForAll` in `server/main.js`). Set it to `false`
> and gate it with your own staff check before using it on a public server.

## Commands

| Command | Description |
| --- | --- |
| `/expedition` (or `/expeditions`) | Toggle the lobby browser |
| `/expedition test` | Solo-test the built-in training template at your position |
| `/expedition invite <id>` | Invite an online player by ID (leader only) |
| `/expedition start` | Start your lobby's expedition (leader only) |
| `/expedition leave` | Leave your party |
| `/expedition abort` | Leave your current expedition instance |
| `/expedition templates` | List registered templates in chat |

## API

Server-side exports via ArcaneMP Framework imports:

```js
const Expeditions = Imports.get("adika713_expeditions");
```

| Export | Description |
| --- | --- |
| `RegisterExpeditionTemplate(def)` | Register a template (see below) |
| `ListTemplates()` | All templates (id, name, players, duration, wave count) |
| `CreateParty(playerId)` | Ensure/create the player's party → party view or `null` |
| `InviteToParty(partyId, targetAccountId)` | Invite an online player → `boolean` |
| `AcceptInvite(partyId, playerId)` | Accept a pending invite → `boolean` |
| `DeclineInvite(partyId, playerId)` | Decline a pending invite → `boolean` |
| `LeaveParty(playerId)` | Leave a party (leader succession) → `true` |
| `KickFromParty(partyId, targetAccountId)` | Leader kicks a member → `boolean` |
| `GetParty(playerId)` | Party view or `null` |
| `CreateLobby(playerId, templateId)` | Open a lobby for the leader's party → lobby view or `null` |
| `JoinLobby(lobbyId, playerId)` | Join a lobby (joins its party) → `boolean` |
| `CloseLobby(lobbyId, byPlayerId?)` | Close a lobby → `boolean` |
| `StartExpedition(lobbyId, byPlayerId?)` | Validate + start; returns instance id or `null` |
| `CompleteExpedition(instanceId)` | Force-complete an instance (rewards + cleanup) → `boolean` |
| `AbortExpedition(instanceId?, playerId?)` | Remove a member (or by instance id) → `boolean` |

Lowercase aliases (`createParty`, `inviteToParty`, …, `registerExpeditionTemplate`,
`listTemplates`) are registered too.

### Template definition

```js
{
  id: "training_ground",          // sanitised id [a-z0-9_.:-], required
  name: "Kiképzőpálya",           // display name
  description: "...",             // shown in the picker
  minPlayers: 1, maxPlayers: 4,   // validated at start (online members)
  durationSec: 900,               // instance time limit; expiry = failed
  entryCoords: { x, y, z, yaw },  // null = leader's position at start
  exitCoords: { x, y, z, yaw },   // null = each member's saved return position
  waves: [                       // ordered, at least one required
    { enemyId: "Goblin_Grunt", count: 3, spawnRadius: 1000,
      maxHealth: null, scale: null }
  ],
  lootTable: [ { item: "health_potion", amount: 1, chance: 1.0 } ],
  xp: 50,                         // awarded on completion (feature-detected)
}
```

**Account IDs:** this resource identifies players by the online `player.id`.
Invite-by-ID therefore needs the target to be online; ID comparison is
string-tolerant, so `"42"` and `42` both work.

Full notes: **[docs/API.md](docs/API.md)** and the design doc
**[docs/DESIGN_expeditions.md](docs/DESIGN_expeditions.md)**.

## How it works

- **Parties/lobbies** live in memory on the server. One open lobby per party;
  joining a lobby = joining the leader's party.
- **Instances** allocate a fresh virtual-world bucket (`player.setVirtualWorld`)
  — the same isolation the academy creator worlds use — save return positions,
  teleport members to the entry point, and spawn waves with
  `NPC.create(enemyId, { disposition: "hostile", preferredOwnerId: leaderId })`.
- **Wave tracking** listens to `npcDied` and runs a cheap 1-second sweep
  (prunes `alive === false`, enforces timers, refreshes HUDs). No per-frame loops.
- **Rewards** roll per member on completion; loot goes through
  `hmp-inventory.items.add` and XP through a feature-detected
  `hmp-progression` call when present. Failures are logged + reported in chat.
- **Cleanup** — completion, failure, abort, disconnect and resource stop all
  despawn remaining NPCs and return members.

## Limitations

- **In-memory only** — restarts drop parties, lobbies and instances (members
  are returned on a clean resource stop; a hard crash may leave a player in
  their bucket until re-login resets the virtual world).
- **Enemy IDs must be real** — a misspelled `enemyId` silently never appears;
  a wave that spawns zero enemies fails the instance with a chat explanation.
- **Loot item names** must exist in the target server's `hmp-inventory`
  catalog, or grants log failures (`health_potion` validity is server-specific).
- **Other members' health** in the party panel depends on server-side reads;
  when unavailable it shows "—".
- The exact `npcDied` payload is defensive-handled (event + sweep), and the
  `hmp-progression` XP method is feature-detected among common names.

## Project layout

```
adika713_expeditions/
  package.json      ArcaneMP manifest (author, client/server scripts, exports)
  server/main.js    parties, lobbies, instances, waves, loot/XP, exports, /expedition
  client/main.js    WebView bridge (Web.createView / Web.emit / emitServer)
  client/ui/        lobby browser, party panel, invite modal, expedition HUD
  docs/API.md       full API reference
  docs/DESIGN_expeditions.md   design notes
  README.md
  LICENSE           MIT
```

## Licence

MIT — see [LICENSE](LICENSE). Free for personal and commercial projects;
attribution appreciated.
