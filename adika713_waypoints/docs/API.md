# adika713_waypoints — API reference

Server-side exports. Get them with:

```js
const Waypoints = Imports.get("adika713_waypoints");
```

PascalCase names are the primary API. Lowercase aliases (`create`, `update`,
`complete`, `remove`, `removeQuest`, `getForPlayer`, `list`) are registered
for convenience.

## Waypoint definition

```js
{
  questId: "wingardium_lesson",     // string, required; sanitised id (lowercase [a-z0-9_.:-])
  id: "feather_1",                  // string, required; unique within the quest
  type: "object_placement",         // "checkpoint" | "area" | "object_placement" (default "checkpoint")

  position: { x: 401200, y: -487000, z: -84900 },
                                    // required; ArcaneMP world units (cm).
                                    // x/y/z must be finite numbers.
                                    // z is the GROUND level at the waypoint —
                                    // the 3D cylinder rises from this point.

  radius: 150,                      // trigger radius in cm (default per type, see below).
                                    // Used for the area map circle, the client
                                    // proximity trigger, and by your quest logic
                                    // for arrival checks. Does not size the 3D
                                    // cylinder unless shapeRadius is also omitted
                                    // for "area" — see shapeRadius.
                                    // `triggerRadius` is an accepted alias.

  shapeRadius: 100,                 // 3D cylinder radius in cm (default per type).
                                    // Clamped to 5000.

  height: 150,                      // 3D cylinder height in cm (default per type).
                                    // Clamped to 10..3000.

  label: "Place the feather",       // string, max 120 chars; shown on the map + HUD.
                                    // Control characters are stripped.

  icon: "UI_T_MiniMap_Waypoint",    // native blip icon name (optional).
                                    // Must name a compass-style icon on the host;
                                    // empty string is allowed for circles only.

  color: "#ffc854",                 // "#RRGGBB" hex string, OR
                                    // [r, g, b] floats 0..1 (values > 1 read as 0..255),
                                    // OR { r, g, b }. Default gold [1, 0.78, 0.3].
                                    // Ignored visually once state is "completed"
                                    // (completed renders green) — the stored
                                    // colour still applies if re-activated.

  state: "active",                  // "active" | "completed" | "hidden" (default "active").
                                    // hidden = no blip, no 3D shape; completed =
                                    // green/dim 3D shape, " ✓" appended to map label.

  order: 1,                         // route sequence number (default 0).
                                    // The lowest-order active waypoint of each
                                    // quest is pulsed on the map as next objective.

  audience: player,                 // REQUIRED. Player object, player id,
                                    // array of either, or "all".
                                    // Waypoints are private unless you pass "all".

  showOnHud: true,                  // optional, default true.
                                    // false = keep the marker off the HUD
                                    // compass/minimap (it still shows on the
                                    // game's main maps). Passed to hmp-blips.

  visible: true,                    // optional, default true.
                                    // false = invisible action trigger: no 3D
                                    // cylinder and no custom-minimap dot, but
                                    // the waypoint stays synced so proximity
                                    // entry events keep firing. For a fully
                                    // off waypoint use state: "hidden".

  virtualWorld: 0,                  // optional number; forwarded to hmp-blips.

  ttlMs: 120000,                    // optional auto-remove delay in milliseconds.
                                    // 0 / omitted = permanent (until removed).
}
```

### Defaults per type

| Type | `radius` (trigger) | `shapeRadius` (3D) | `height` (3D) |
| --- | --- | --- | --- |
| `checkpoint` | 100 cm | 100 cm | 150 cm |
| `object_placement` | 80 cm | 80 cm | 120 cm |
| `area` | 500 cm | follows `radius` | 100 cm |

For `area` waypoints two `hmp-blips` entries are created: a centre marker
and a search circle whose radius is `radius` converted from cm to metres.

## Functions

### `CreateWaypoint(def) → publicWaypoint`

Validates and stores the waypoint (upsert on `questId:id` — creating with an
existing pair replaces it), arms its TTL if set, syncs its `hmp-blips`
marker (+ area circle), recomputes the quest's route pulse, and pushes the
3D shapes to every audience player. Throws `TypeError` on malformed input
(missing/invalid `questId`, `id`, `position`, `type`, or `audience`).

### `UpdateWaypoint(questId, id, patch) → publicWaypoint | null`

Patches any of `position`, `label`, `icon`, `color`, `state`, `type`,
`radius`/`triggerRadius`, `shapeRadius`, `height`, `visible`, `order`,
`audience`, `showOnHud`, `virtualWorld`, `ttlMs`, then re-syncs everything
(blip, pulse, shapes). Returns `null` when the waypoint does not exist.

### `CompleteWaypoint(questId, id) → publicWaypoint | null`

Shorthand for `UpdateWaypoint(..., { state: "completed" })`. Completed
waypoints render green with a dimmed fill in the world and gain a `✓` in
the map label; they stay visible until removed or re-activated.

### `RemoveWaypoint(questId, id) → boolean`

Removes one waypoint (blips + shapes cleaned up, route pulse recomputed).
Returns whether anything was removed.

### `RemoveQuestWaypoints(questId) → number`

Removes every waypoint of a quest; returns how many were removed.

### `GetWaypointsForPlayer(playerRef) → publicWaypoint[]`

All waypoints visible to the player (own audience or `"all"`).
`playerRef` may be a player object or a player id; unknown refs return `[]`.

### `ListWaypoints(questId?) → publicWaypoint[]`

All waypoints of one quest, or of every quest when the argument is omitted.

### `SetNavigationRoute(coords, label, options?) → publicWaypoint`
### `SetNavigationRoute(def) → publicWaypoint`

Creates (or replaces) a navigation waypoint — quest `"navigation"`, id
`"route"` unless overridden via `options`/`def` — and instructs every
audience client to draw the game's **native gold GPS route**
(`Blips.setRoute(key, label)` on the client, targeting the waypoint's
`hmp-blips` key `hmp:adika713_waypoints:<questId>:<id>`; for `area` types
the circle key `:area` is routed to, so the line stops at the ring).

Accepted forms:

```js
// Coordinates form (label and options separate):
Waypoints.SetNavigationRoute({ x: 402000, y: -486500, z: -84800 }, "Arena", { audience: player });
Waypoints.SetNavigationRoute([402000, -486500, -84800], "Arena", { audience: player });

// Definition form (any normal waypoint fields; position may be `coords`):
Waypoints.SetNavigationRoute({
  position: { x: 402000, y: -486500, z: -84800 },
  label: "Arena", audience: player, color: "#ff5533",
  questId: "navigation", id: "arena", // optional overrides
});
```

The route waypoint defaults to `order: -1000`, so it also wins the
quest-route pulse. Each client follows **one** gold route at a time —
setting a new one replaces the last. While the player has placed their own
map waypoint, their purple line takes over the minimap; the big map keeps
drawing your route beside it. Scripts **cannot** clear the player's own
waypoint (the host exposes no such function — the client probes candidate
names and otherwise tells the player to remove their purple marker), so a
placed purple waypoint can hide the gold line on the minimap only.

The client retries `Blips.setRoute` for ~10 s (250 ms interval, every
attempt logged to the client console; summary toasts in-game), retries
immediately when the target `hmp-blips` marker lands, and **clears the
route automatically when the player enters the destination's trigger
radius**. If the host never accepts a route, the client falls back to a
gold `Shapes` guide line drawn from the player to the target (updated
1 Hz), on top of the always-active pulsed marker + distance readout.

### `ClearNavigationRoute(questId?, id?) → boolean`

Removes the navigation waypoint (which also ends its gold route, since
removing the routed blip ends the route) and tells audience clients to
clear the line (`Blips.clearRoute()` when it is ours). Defaults to quest
`"navigation"`, id `"route"`. Returns whether a waypoint was removed.

A **publicWaypoint** is the definition with live player objects resolved:
`audience` comes back as player ids or `"all"`, and the normalised
`radius`, `shapeRadius`, `height`, `color` (float array), `state`, `order`,
`showOnHud` and `ttlMs` reflect the stored values.

## Client events

| Event | Direction | Payload |
| --- | --- | --- |
| `adika713_waypoints:sync` | server → owning client | `{ waypoints: clientWaypoint[] }` — full visible set, sent **once on connect** only; the client diffs `Shapes` cylinders from it. |
| `adika713_waypoints:upsert` | server → owning client | `{ waypoint: clientWaypoint }` — single changed waypoint (create/update/complete), sent only to its audience. |
| `adika713_waypoints:remove` | server → owning client | `{ questId, id }` — single removed waypoint, sent only to its former audience. |
| `adika713_waypoints:hud` | client → local (same client runtime) | `{ waypoints: [{ questId, id, position, color, state, order, label }] }` — re-emitted on each sync so a custom HUD can draw minimap dots. Invisible (`visible: false`) waypoints are excluded. |
| `adika713_waypoints:navigate` | server → owning client | `{ questId, id, key, label, position, type }` — draw the native gold route (`Blips.setRoute`) to the `hmp-blips` key. Sent by `SetNavigationRoute`. |
| `adika713_waypoints:navigate:clear` | server → owning client | `{ questId, id, key }` — clear the gold route. Sent by `ClearNavigationRoute`. |
| `adika713_waypoints:server:playerEntered` | server → local (same server runtime) | `{ waypointId, questId, playerId, waypoint }` — a player entered an active waypoint's trigger radius. See next section. |
| `adika713_waypoints:server:playerExited` | server → local (same server runtime) | `{ waypointId, questId, playerId, waypoint }` — a player left a trigger radius they were inside. Symmetric to entered; validated by audience/existence (no distance re-check on exit). |

Position semantics: in both events, `position` is the ground point
(`x, y, z` in cm) and the 3D cylinder's z anchors at that base.

## Chat commands (test/debug)

```
/questwp test                         spawn the 3-step demo quest around the caller
/questwp list                         list the caller's visible waypoints
/questwp complete <quest> <id>        complete one waypoint
/questwp remove <quest> <id>          remove one waypoint
/questwp clear                        remove the whole "test" quest
```

Gate these before shipping: `CONFIG.allowTestCommandForAll` in
`server/main.js` (default `true` for easy testing).

## Player-entered events (invisible triggers)

Clients watch trigger radii locally (every 250 ms, 3D distance to the
ground point) and report entries to the server over
`adika713_waypoints:client:playerEntered`. The server re-validates —
waypoint exists and is `active`, the player is in its audience, and the
server-side position is inside `radius + 200 cm` lag margin — then
broadcasts the public event. It fires **once per entry**: the client
re-arms only after the player leaves the radius (or the waypoint is
removed/completed). Visible checkpoints fire it too, not just
`visible: false` triggers.

Listen server-side in your own resource:

```js
Events.on("adika713_waypoints:server:playerEntered", (data) => {
  // data = { waypointId, questId, playerId, waypoint }
  if (data.questId === "ambush" && data.waypointId === "gate_tripwire") {
    // trip the ambush for data.playerId (resolve the player object yourself)
  }
});
```

Typical invisible-trigger recipe: `CreateWaypoint({ ..., visible: false,
triggerRadius: 200, audience: player })`, optionally
`CompleteWaypoint`/`RemoveWaypoint` when the action fires. Note that
`visible: false` only hides the 3D cylinder and the custom-minimap dot —
for full secrecy from the native map/HUD compass also pass
`showOnHud: false` (or use `state: "hidden"`, which disables the trigger
entirely).

## Behaviour notes

- **Audience is mandatory** in `CreateWaypoint` — quest markers are private
  by default. Pass `"all"` only for world-shared objectives.
- **Route:** the lowest-`order` active waypoint of each quest is pulsed on
  the map as the next objective. For an actual drawn line use
  `SetNavigationRoute`, which drives the host's native gold route
  (`Blips.setRoute`); the pulse + distance readout remain the fallback on
  hosts without it.
- **Minimap visibility:** markers are created with `showOnHud: true` by
  default, so they appear on the game's HUD compass/minimap and (since
  ArcaneMP 1.16) on the game's maps with their label. If your server hides
  the native Minimap HUD group behind a custom minimap, draw dots from the
  `adika713_waypoints:hud` local client event — and keep the native map
  page enabled so the labelled map markers remain reachable.
- **Lifecycle:** in-memory only. Restarting the server drops waypoints;
  re-create them when the quest starts/resumes. A player disconnect removes
  that player's blip registrations but keeps registry entries, so markers
  re-sync if the player returns in the same server session.
- **Failure posture:** malformed definitions throw `TypeError`; downstream
  sync failures (e.g. `hmp-blips` unavailable) are logged, never fatal —
  client 3D shapes keep working without map icons.
- **Units:** positions and radii/heights are centimetres. The only metre
  value is internal: the `hmp-blips` area circle radius.
