# adika713_camera — API reference

Server-side exports. Get them with:

```js
const Camera = Imports.get("adika713_camera");
```

PascalCase names are the primary API. Lowercase aliases (`getGallery`,
`getPhoto`, `deletePhoto`, `savePhoto`) are registered for convenience.

`playerRef` everywhere accepts a player object or an online `player.id`
(number or numeric string). Photos are keyed by that id server-side, so
reads also work for offline ids.

## `GetGallery(playerRef, opts?)` → photo views (newest first)

```js
Camera.GetGallery(player.id);                                  // metadata + preview
Camera.GetGallery(player.id, { includeFrames: true });         // + every frame
```

Default view (no frames — cheap enough for pickers/lists):

```js
{
  photoId: "photo-m3x…-12",
  ownerId: 42,
  takenAt: 1765584000000,     // epoch ms
  x, y, z,                    // capture centre (cm)
  yaw, extent,                // capture yaw/extent (cm span)
  frameCount: 4,
  preview: "data:image/png;base64,…",   // first burst frame (thumbnail)
}
```

## `GetPhoto(playerRef, photoId)` → full photo | `null`

As above, plus `frames: [dataURI, …]` with every burst frame in order.
Only photos owned by `playerRef` resolve (ownership is always checked).

## `DeletePhoto(playerRef, photoId)` → `boolean`

Removes the photo from the owner's gallery and persists. Articles in
`adika713_newspaper` keep their own snapshot and are unaffected.

## `SavePhoto(playerRef, frames, meta?)` → saved photo view (with frames) | `null`

Programmatic ingest (the client burst path uses it too):

- `frames`: array of PNG data URIs. Entries not starting with
  `data:image/png`, or longer than ~1.5M chars, are dropped; at most 4 kept.
- `meta`: optional `{ x, y, z, yaw, extent }` capture metadata.
- Returns `null` when no valid frame remains.
- Per-player cap (24) drops the oldest photos.

## Server-local event: `adika713_camera:server:getGallery`

For resources that prefer the event bus over imports:

```js
Events.emit("adika713_camera:server:getGallery", JSON.stringify({
  playerId: 42,
  includeFrames: false,        // optional
  replyEvent: "my:gallery",    // optional; default below
}));
Events.on("adika713_camera:server:getGallery:result", (raw) => {
  const { playerId, photos } = JSON.parse(raw);   // photos = GetGallery(...)
});
```

## Client events

Client → server (UI-driven players):

| Event | Payload |
| --- | --- |
| `adika713_camera:client:savePhoto` | `{ frames, x, y, z, yaw, extent }` |
| `adika713_camera:client:getGallery` | `{}` |
| `adika713_camera:client:getPhoto` | `{ photoId }` |
| `adika713_camera:client:deletePhoto` | `{ photoId }` |

Server → client:

| Event | Payload |
| --- | --- |
| `adika713_camera:toggle` | `{}` — from `/camera` |
| `adika713_camera:galleryOpen` | `{}` — from `/camera gallery` |
| `adika713_camera:gallery` | `{ photos }` (metadata + previews) |
| `adika713_camera:photo` | `{ photo }` (full frames, or `null`) |
| `adika713_camera:saved` | `{ photoId, count }` |
| `adika713_camera:saveFailed` | `{}` |
| `adika713_camera:deleted` | `{ photoId }` |

## Commands

| Command | Effect |
| --- | --- |
| `/camera` | Toggle camera mode |
| `/camera gallery` | Open the gallery |
| `/camera list` | Chat: your photo ids |

## Client capture mechanics (for other camera-like features)

- Availability probe: `typeof MapCapture !== "undefined"` plus
  `MapCapture.capture/busy/lastImage` functions.
- `MapCapture.capture({ name, x, y, z?, yaw, size: 512, extent, fog: false })`
  queues one frame; poll `busy()`, then read the host `mapCaptured` event
  `{ name, ok, bytes, error, x, y, yaw, z, extent, size }` and
  `lastImage(maxBytes)` for the PNG data URI.
- Capture names must be 1–64 chars of `[A-Za-z0-9_-]`; use a unique prefix so
  your handler can ignore other resources' captures.
- Top-down only: the camera looks straight down from `z` (default: player
  + 5000 cm); `yaw` rotates the image so its top edge faces that direction;
  `extent` is the centimetre span edge-to-edge (zoom).
