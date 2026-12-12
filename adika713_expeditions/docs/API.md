# adika713_expeditions — API reference

Server-side exports. Get them with:

```js
const Expeditions = Imports.get("adika713_expeditions");
```

PascalCase names are the primary API. Lowercase aliases (`createParty`,
`inviteToParty`, `acceptInvite`, `declineInvite`, `leaveParty`,
`kickFromParty`, `getParty`, `createLobby`, `joinLobby`, `closeLobby`,
`startExpedition`, `completeExpedition`, `abortExpedition`,
`registerExpeditionTemplate`, `listTemplates`) are registered for convenience.

Player identity throughout is the online `player.id` (the "account id");
ID comparisons are string-tolerant (`42` ≡ `"42"`).

## Templates

### `RegisterExpeditionTemplate(def)` → template view

Registers (or replaces) a template and re-broadcasts the lobby list.
Throws a `TypeError` on invalid definitions.

```js
{
  id: "training_ground",          // [a-z0-9][a-z0-9_.:-]{0,63}, required
  name: "Kiképzőpálya",           // display name (any text)
  description: "",                // picker text
  minPlayers: 1,                  // >= 1
  maxPlayers: 4,                  // >= minPlayers expected
  durationSec: 900,               // min 30; expiry fails the instance
  entryCoords: { x, y, z, yaw? } | null,   // null → leader position at start
  exitCoords:  { x, y, z, yaw? } | null,   // null → saved return positions
  waves: [                       // >= 1 required, played in order
    {
      enemyId: "Goblin_Grunt",    // real game enemy id (see Limitations)
      count: 3,                   // 1..60
      spawnRadius: 1000,          // cm, ring around the entry point
      maxHealth: null,            // optional; applied via setMaxHealth
      scale: null,                // optional; applied via setScale
    },
  ],
  lootTable: [                   // rolled per member on completion
    { item: "health_potion", amount: 1, chance: 1.0 },
  ],
  xp: 0,                          // completion XP (feature-detected adapter)
}
```

Coordinates are ArcaneMP world units (cm). `spawnRadius` is clamped to >= 200.

### `ListTemplates()` → `[{ id, name, description, minPlayers, maxPlayers, durationSec, waveCount }]`

Built-ins: `training_ground` ("Kiképzőpálya", 1–4 players, 2 waves, 50 XP) and
`forbidden_forest` ("Tiltott Rengeteg", 2–6 players, 2 waves, 150 XP).

## Parties

### `CreateParty(playerId)` → party view | `null`
Ensures the player has a party (creates a solo party if needed) and pushes the
party view to all members.

### `InviteToParty(partyId, targetAccountId)` → `boolean`
Target must be **online** and not already a member. Records a pending invite
and pushes `adika713_expeditions:invite` `{ partyId, fromId, fromName }` to
the target's client (which shows the invite modal). The inviter gets a chat
confirmation.

### `AcceptInvite(partyId, playerId)` → `boolean`
Leaves the player's current party, joins the inviting party (max-player limit
of the party's open lobby is respected), clears all of the player's invites.

### `DeclineInvite(partyId, playerId)` → `boolean`
Drops one pending invite.

### `LeaveParty(playerId)` → `true`
Blocked while the player is inside an instance (use `AbortExpedition`).
Leadership passes to the next member; an empty party is dissolved and its
lobby closed.

### `KickFromParty(partyId, targetAccountId)` → `boolean`
Target must not be the leader. Also works mid-instance (force).

### `GetParty(playerId)` → party view | `null`

Party view shape:

```js
{
  partyId: "party-<n>",
  leaderId: number,
  selfId: number | undefined,   // only set in per-player pushes (client UI)
  members: [
    { id, name, isLeader, online, healthPct /* number|null */ },
  ],
}
```

## Lobbies

### `CreateLobby(playerId, templateId)` → lobby view | `null`
The caller must lead their party, must not be inside an instance, and the
template must exist. Any previous open lobby of the party is closed first.

### `JoinLobby(lobbyId, playerId)` → `boolean`
Joins the lobby's party (leaving any current party). Fails when the lobby is
closed/full.

### `CloseLobby(lobbyId, byPlayerId?)` → `boolean`
When `byPlayerId` is given it must match the lobby leader.

Lobby view shape:

```js
{
  lobbyId: "lobby-<n>", templateId, templateName,
  leaderId, leaderName, partyId,
  players, maxPlayers, minPlayers,   // players = party size
  state: "open" | "running" | "closed",
}
```

## Instances

### `StartExpedition(lobbyId, byPlayerId?)` → instance id | `null`
Validates leader (when given), template, party, and online member count
within `[minPlayers, maxPlayers]`. On success: fresh virtual-world bucket
(`910000+n`), return positions saved, members teleported to the resolved
entry point, wave 1 spawned. If wave 1 spawns zero enemies the instance
fails immediately with a chat explanation.

### `CompleteExpedition(instanceId)` → `boolean`
Force-completes: grants rewards (loot rolls + XP), returns everyone, despawns
remaining NPCs, closes the lobby.

### `AbortExpedition(instanceId?, playerId?)` → `boolean`
With a `playerId`, removes that member from their current instance (returns
them, clears their HUD); if nobody remains the instance is cleaned up. With
only an instance id, removes its leader.

### Failure paths
Timer expiry, zero-enemy waves, and "no online members left" fail the
instance (no rewards) and return everyone via the same cleanup.

## Client events

Client → server (UI actions; payloads are JSON objects):

| Event | Payload |
| --- | --- |
| `adika713_expeditions:client:open` | `{}` — full state push (`open`) |
| `adika713_expeditions:client:createLobby` | `{ templateId }` |
| `adika713_expeditions:client:joinLobby` | `{ lobbyId }` |
| `adika713_expeditions:client:closeLobby` | `{}` — own lobby |
| `adika713_expeditions:client:startLobby` | `{}` — own lobby |
| `adika713_expeditions:client:invite` | `{ targetId }` (leader only) |
| `adika713_expeditions:client:acceptInvite` | `{ partyId }` |
| `adika713_expeditions:client:declineInvite` | `{ partyId }` |
| `adika713_expeditions:client:leaveParty` | `{}` |
| `adika713_expeditions:client:kick` | `{ targetId }` (leader only) |
| `adika713_expeditions:client:abort` | `{}` — leave current instance |

Server → client:

| Event | Payload |
| --- | --- |
| `adika713_expeditions:open` | `{ selfId, templates, lobbies, party, myLobby, invites, instance }` |
| `adika713_expeditions:toggle` | `{ templates }` (from `/expedition`) |
| `adika713_expeditions:lobbies` | `{ lobbies, templates }` (broadcast on change) |
| `adika713_expeditions:party` | `{ party }` (per-recipient `selfId`) |
| `adika713_expeditions:invite` | `{ partyId, fromId, fromName }` |
| `adika713_expeditions:hud` | `{ hud }` or `{ hud: null }` on exit; hud = `{ instanceId, templateId, templateName, state, wave, totalWaves, remaining, kills, endsInSec }` |

Player-facing notices are sent as chat through the `academy:chat:local`
channel when available, falling back to `player.sendChat`.

## Commands

| Command | Notes |
| --- | --- |
| `/expedition` | Toggle browser (alias: `/expeditions`) |
| `/expedition test` | Solo run of `training_ground` at the caller's position; gated by `CONFIG.allowTestCommandForAll` (default `true`) |
| `/expedition invite <id>` | Leader-only quick invite |
| `/expedition start` | Start own lobby (leader) |
| `/expedition leave` | Leave party |
| `/expedition abort` | Leave current instance |
| `/expedition templates` | Chat list of template ids/names |

## Adapters & limitations

- **Loot**: `Imports.get("hmp-inventory").items.add(player, item, amount)`
  (awaited when it returns a promise). Each failure is logged; the run still
  completes. Item names must exist in the server's catalog.
- **XP**: `hmp-progression` is probed for `addXp` / `awardXp` /
  `addExperience` / `gainXp` (first function found wins). Absent → XP is
  skipped silently (chat still reports the intended amount).
- **Death tracking**: `npcDied` listener plus a 1 s sweep pruning
  `alive === false` NPCs — robust to either delivery shape.
- **In-memory only**: restarts drop all state; clean resource stops return
  members and despawn NPCs.
- **Enemy ids** must be real; `NPC.create` with a bad id yields a
  never-appearing NPC and the zero-spawn guard fails the instance.
