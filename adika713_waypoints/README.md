# adika713_waypoints

**Standalone Quest Waypoint & 3D Checkpoint System for ArcaneMP (HogwartsMP).**

Show quest objectives the GTA way: a glowing 3D checkpoint cylinder in the
world, a marker on the compass/minimap and on the game's own maps, and a
distance readout — grouped by quest, sequenced by order, and visible only to
the players you choose.

```js
const Waypoints = Imports.get("adika713_waypoints");

Waypoints.CreateWaypoint({
  questId: "wingardium_lesson",
  id: "feather_1",
  type: "object_placement",
  position: { x: 401200, y: -487000, z: -84900 }, // cm — the GROUND point
  radius: 150,        // trigger radius, cm
  shapeRadius: 100,   // 3D cylinder radius, cm
  height: 120,        // 3D cylinder height, cm
  label: "Place the feather on the desk",
  color: "#ffc854",   // hex, or [r, g, b] floats 0..1
  order: 1,
  audience: player,   // player, player id(s), or "all"
});
```

- ArcaneMP **1.18.0** · HMP Foundations **0.13.0** (`hmp-blips` dependency)
- Author: **Adika713** · Licence: **MIT**

## Features

- **GTA 5-style 3D checkpoints** — translucent client `Shapes` cylinders that
  sit flat on the ground point you pass. Standard RPG sizing by default
  (checkpoint: 1 m radius × 1.5 m tall), no more giant floating pillars.
- **Map blips** — synced server-side through `hmp-blips`: compass/minimap
  marker with distance (`showOnHud`, on by default) and a labelled marker on
  the game's Overland/castle/Hogsmeade maps.
- **Fully configurable** — coordinates, trigger `radius`, visual
  `shapeRadius`, `height`, `color` (hex or RGB array), `label`, `icon`,
  `ttlMs` auto-expiry, `virtualWorld`, and per-waypoint `showOnHud` toggle.
- **Quests & sequencing** — waypoints belong to a `questId`; the
  lowest-order active waypoint is pulsed on the map as the "next objective".
- **Three types** — `checkpoint` (go here), `object_placement` (place/use
  something here), `area` (search zone: centre marker + map circle).
- **Per-player audiences** — quest markers are private by default. Pass a
  player object, player id(s), or `"all"` for world-shared objectives.
- **Native GPS navigation** — `SetNavigationRoute` draws the game's own
  gold mission route (`Blips.setRoute`) to a waypoint, with the pulsed
  marker + distance readout as automatic fallback on older hosts.
- **Invisible action triggers** — `visible: false` waypoints render no 3D
  cylinder and no minimap dot, but still fire a server event the first time
  a player steps inside their trigger radius, every entry.
- **Completion states** — `CompleteWaypoint` turns the cylinder green, dims
  its fill, and ticks the map label (`✓`) until you remove it.
- **Graceful degradation** — without `hmp-blips` the 3D checkpoints still
  work; only map icons are skipped (and logged).

## Installation

1. Make sure **HMP Foundations 0.13.0** is installed (you need `hmp-blips`).
2. Copy the `adika713_waypoints` folder into your server's `resources/`
   folder:

   ```
   ArcaneMPServer/
     resources/
       hmp-blips/
       adika713_waypoints/   <- this resource
   ```

3. Restart the server. ArcaneMP auto-discovers resources in `resources/` —
   **no `server.cfg` / `server.json` entries are needed**.

## Quick test

In-game:

```
/questwp test
```

Spawns three checkpoints around you (gold / green / blue) at
1.5 m height with a 1 m cylinder radius, each restricted to you. For
isolated checks there are also single-purpose commands that spawn exactly
at your feet: `/questwp normal` (visible checkpoint), `/questwp waypoint`
(gold GPS route to it), `/questwp invisible` (3 m trigger zone that chats
on every exit/re-entry). Then try:

```
/questwp normal
/questwp waypoint
/questwp invisible
/questwp list
/questwp complete test step1
/questwp remove test step2
/questwp clear
```

`/questwp clear` removes every waypoint targeting you.

> ⚠️ The test command is open to everyone by default
> (`CONFIG.allowTestCommandForAll` in `server/main.js`). Set it to `false`
> and gate it with your own staff check before using it on a public server.

## API

Server-side exports via ArcaneMP Framework imports:

```js
const Waypoints = Imports.get("adika713_waypoints");
```

| Export | Description |
| --- | --- |
| `CreateWaypoint(def)` | Create or replace a waypoint (upsert on `questId:id`) |
| `UpdateWaypoint(questId, id, patch)` | Patch position/size/color/label/… and re-sync |
| `CompleteWaypoint(questId, id)` | Mark completed (green in world, `✓` on map) |
| `RemoveWaypoint(questId, id)` | Remove one waypoint → `boolean` |
| `RemoveQuestWaypoints(questId)` | Remove a whole quest → count removed |
| `GetWaypointsForPlayer(playerRef)` | All waypoints visible to a player |
| `ListWaypoints(questId?)` | All waypoints of a quest (or every quest) |
| `SetNavigationRoute(coords, label, options?)` | Waypoint + native gold GPS route to it |
| `ClearNavigationRoute(questId?, id?)` | Remove the route waypoint and clear the gold line |

Lowercase aliases (`create`, `update`, `complete`, `remove`, `removeQuest`,
`getForPlayer`, `list`) are registered too.

### Examples

```js
// A big, tall checkpoint with a custom colour:
Waypoints.CreateWaypoint({
  questId: "dragon_trial", id: "arena_gate", type: "checkpoint",
  position: { x: 402000, y: -486500, z: -84800 },
  radius: 400, shapeRadius: 300, height: 400,
  color: "#ff5533", label: "Enter the arena", order: 1,
  audience: "all",
});

// Move / resize / recolour it later:
Waypoints.UpdateWaypoint("dragon_trial", "arena_gate", {
  position: { x: 402100, y: -486400, z: -84800 },
  shapeRadius: 200, height: 250, color: [0.3, 0.9, 0.4],
});

// Finish it, then clean up the whole quest:
Waypoints.CompleteWaypoint("dragon_trial", "arena_gate");
Waypoints.RemoveQuestWaypoints("dragon_trial");

// Lead the player there with the game's gold GPS route instead of a plain marker:
Waypoints.SetNavigationRoute(
  { x: 402000, y: -486500, z: -84800 }, "Head to the arena",
  { audience: player }
);
Waypoints.ClearNavigationRoute(); // removes the "navigation" route waypoint

// Invisible trigger: fires once per entry, server-side (see below):
Waypoints.CreateWaypoint({
  questId: "ambush", id: "gate_tripwire", type: "checkpoint",
  position: { x: 401800, y: -486900, z: -84900 },
  triggerRadius: 200, visible: false, label: "Gate", audience: "all",
});
```

Full parameter lists and behaviour notes: **[docs/API.md](docs/API.md)**.

### Reacting when a player enters a waypoint

Subscribe server-side — the event fires **once per entry** (it re-arms when
the player leaves) for invisible triggers and visible checkpoints alike,
after server-side position/audience validation:

```js
Events.on("adika713_waypoints:server:playerEntered", (data) => {
  // data = { waypointId, questId, playerId, waypoint }
  if (data.questId === "ambush" && data.waypointId === "gate_tripwire") {
    // trip the ambush for data.playerId
  }
});
```

## How it works

The server keeps a validated in-memory registry (`questId → id → waypoint`).
Every mutation:

1. projects the waypoint into `hmp-blips` (marker, plus a metre-radius
   circle for `area` types; lowest-order active waypoint pulsed), and
2. sends a full-sync `adika713_waypoints:sync` event to each audience
   player; the client diffs that list into `Shapes` cylinders (the
   coordinate is the ground point — the shape's z anchors at its base).

It also re-emits the visible set as a local client event,
`adika713_waypoints:hud`, so custom HUDs can draw minimap dots themselves
(useful if your HUD hides the native Minimap group — then keep the game's
native **map page** enabled so `hmp-blips` markers still show on the maps).
Clients additionally watch trigger radii locally and report entries to the
server, and draw the native gold route when `SetNavigationRoute` asks.

Stopping the resource cleans up: `hmp-blips` drops this resource's markers
automatically, and every client destroys its shapes.

## Limitations

- **In-memory only** — restarting the server drops all waypoints. Re-create
  them when a quest starts/resumes.
- **One gold route per client** — `SetNavigationRoute` uses the host's
  native `Blips.setRoute` (retried ~10 s with per-attempt debug logging,
  re-triggered when the target marker lands, auto-cleared on arrival);
  setting a new route replaces the last, and the player's own map waypoint
  (purple line) hides it on the minimap while placed — scripts cannot
  clear the player's own waypoint — though the big map keeps showing your
  route. If the host never accepts a route, a gold `Shapes` guide line to
  the target is drawn instead (plus the pulsed marker + distance).
- Positions are in centimetres (ArcaneMP world units); `hmp-blips` circle
  radii are metres — conversion is handled for you.

## Project layout

```
adika713_waypoints/
  package.json      ArcaneMP manifest (author, exports, hmp-blips dependency)
  server/main.js    registry, validation, hmp-blips sync, exports, /questwp
  client/main.js    Shapes 3D checkpoints + HUD minimap forwarding
  docs/API.md       full API reference
  README.md
  LICENSE           MIT
```

## Licence

MIT — see [LICENSE](LICENSE). Free for personal and commercial projects;
attribution appreciated.
