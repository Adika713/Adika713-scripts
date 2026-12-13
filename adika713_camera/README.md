# adika713_camera

**Wizard Camera for ArcaneMP (HogwartsMP) — burst "moving photos" and a personal gallery.**

Press `/camera`, frame the scene through a vignette + focus reticle, zoom, and
shoot: the camera fires a burst of 4 frames that cycle like a wizarding
moving photograph in your gallery — and in the *Daily Prophet*
(`adika713_newspaper`).

```js
const Camera = Imports.get("adika713_camera");

// The author's gallery (metadata + first-frame preview by default):
const photos = Camera.GetGallery(player.id);
// Full photo with every burst frame:
const photo = Camera.GetPhoto(player.id, photos[0].photoId);
```

- ArcaneMP **1.18.0** · no hard dependencies (`adika713_newspaper` optionally reads the gallery)
- Author: **Adika713** · Licence: **MIT**
- Player-facing text is Hungarian; code and API are English.

## ⚠️ About screenshots on ArcaneMP (please read)

ArcaneMP 1.18.0 has **no first-person screenshot native** — there is no
`screenshotBasic` / `saveScreenshot`; the documented render-to-PNG natives are
`MapCapture` (top-down orthographic world render, PNG data URI via
`MapCapture.lastImage()`) and `Portrait` (avatar portraits only).
`Camera.capture()` returns only the camera's view state, never pixels.

So this camera shoots **bird's-eye portraits of the scene around you**, with
the photo's top edge facing your current yaw — the closest thing to a
photograph the host API offers, and honestly perfect for newspaper aerials of
Quidditch pitches, castle grounds and crowds. Zoom changes the captured
extent (smaller = closer). Design notes: [docs/DESIGN_camera.md](docs/DESIGN_camera.md).

## Features

- **Camera mode** — `/camera` toggles a full-screen overlay: CSS vignette,
  focus reticle, zoom readout, shutter button. `Space` shoots, `+`/`−` or the
  mouse wheel zooms (600–6000 cm extent), `G` opens the gallery, `Esc` closes.
- **Burst "moving photos"** — shooting fires 4 `MapCapture` frames ~300 ms
  apart (waiting out the host's `busy()` gate each time), hides the overlay
  while capturing, then saves the burst as one photo. Frames cycle like a GIF
  in the gallery detail view and in the newspaper.
- **Persistent personal gallery** — photos are stored server-side per player
  (`data/photos.json`, atomic writes): up to 24 photos each, oldest dropped.
  Gallery UI shows a thumbnail grid; select a photo to watch it move, or
  delete it.
- **Graceful failure** — if `MapCapture` is unavailable on a host, every
  action notifies the player in Hungarian and logs; nothing crashes.

## Installation

1. Copy the `adika713_camera` folder into your server's `resources/` folder:

   ```
   ArcaneMPServer/
     resources/
       adika713_camera/   <- this resource
   ```

2. Restart the server. ArcaneMP auto-discovers resources in `resources/` —
   **no `server.cfg` / `server.json` entries are needed**.

## Quick test

In-game:

```
/camera            (open camera mode; Space = burst photo, +/- = zoom)
/camera gallery    (open your photo gallery)
/camera list       (chat list of your photo ids)
```

Take a photo, press `G`, click it — the burst should cycle. With
`adika713_newspaper` installed, journalists can attach it to articles.

## Commands

| Command | Description |
| --- | --- |
| `/camera` | Toggle camera mode |
| `/camera gallery` | Open the gallery |
| `/camera list` | List your photo ids in chat |

Keys in camera mode: `Space` shoot · `+`/`−`/wheel zoom · `G` gallery · `Esc` close.
In the gallery: `Esc` back/close.

## API

Server-side exports via ArcaneMP Framework imports:

```js
const Camera = Imports.get("adika713_camera");
```

| Export | Description |
| --- | --- |
| `GetGallery(playerRef, opts?)` | The player's photos, newest first. Default: metadata + `preview` (first frame); `opts.includeFrames: true` adds all frames |
| `GetPhoto(playerRef, photoId)` | One full photo incl. `frames[]`, or `null` |
| `DeletePhoto(playerRef, photoId)` | Delete an owned photo → `boolean` |
| `SavePhoto(playerRef, frames, meta?)` | Store a burst (validated data URIs) → saved photo view or `null` |

Lowercase aliases (`getGallery`, `getPhoto`, `deletePhoto`, `savePhoto`) too.
`playerRef` is a player object or an online `player.id`.

Photo shape:

```js
{
  photoId: "photo-…", ownerId: 42,
  frames: ["data:image/png;base64,…", …],   // GetPhoto / includeFrames only
  preview: "data:image/png;base64,…",       // first frame (gallery view)
  frameCount: 4, takenAt: 1765…, x, y, z, yaw, extent,
}
```

The spec-named server-local event also works — other resources can ask for a
gallery without imports:

```js
Events.emit("adika713_camera:server:getGallery", JSON.stringify({
  playerId: 42, includeFrames: false,       // replyEvent optional
}));
Events.on("adika713_camera:server:getGallery:result", (raw) => {
  const { playerId, photos } = JSON.parse(raw);
});
```

Full reference: **[docs/API.md](docs/API.md)**.

## How it works

1. `/camera` → server tells the client to open camera mode (one WebView:
   vignette overlay + gallery panels, gold-on-dark, serif).
2. Shooting runs the burst sequentially: `MapCapture.capture({name, x, y,
   yaw, size: 512, extent: zoom, fog: false})` → wait for the host
   `mapCaptured` event → `MapCapture.lastImage(cap)` → next frame (~300 ms).
   Our own captures are filtered from other resources' (`academy-ui`'s
   minimap uses the same native under a different name, and politely skips
   while a capture is busy).
3. Frames are sent to the server, validated (PNG data URIs, size caps),
   appended to the player's gallery in `data/photos.json`, and the gallery
   view refreshes. The UI cycles frames at ~450 ms for the moving effect.

## Limitations

- **Top-down photos only** — inherent to the host API (see above). No
  first-person screenshots, no video.
- **Storage cost** — a 512×512 PNG burst is a few hundred KB per frame;
  frames are capped (~1.1 MB binary each) and galleries cap at 24 photos.
  `data/photos.json` grows accordingly; back it up with your server data.
- **Shared capture bus** — `MapCapture` runs one capture at a time host-wide;
  bursts briefly pause other consumers (e.g. the academy-ui minimap recapture).
- In-memory nothing: galleries survive restarts (JSON file), but deleting
  `data/photos.json` deletes every photo.

## Project layout

```
adika713_camera/
  package.json      ArcaneMP manifest (author, client/server scripts, exports)
  server/main.js    gallery storage (fs), exports, /camera, getGallery event
  client/main.js    camera mode state, MapCapture burst, gallery bridge
  client/ui/        vignette overlay (reticle, zoom, shutter) + gallery grid/detail
  docs/API.md       full API reference
  docs/DESIGN_camera.md   architecture + natives research
  README.md
  LICENSE           MIT
```

## Licence

MIT — see [LICENSE](LICENSE). Free for personal and commercial projects;
attribution appreciated.
