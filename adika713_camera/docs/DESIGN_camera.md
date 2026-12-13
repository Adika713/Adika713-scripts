# DESIGN — adika713_camera (v1.0.0)

Wizard Camera: camera mode + burst "moving photos" + persistent gallery.
Author: Adika713. ArcaneMP 1.18.0, no hard dependencies. Player-facing text
Hungarian; code/API English.

## 1. Natives research (the screenshot question)

There is **no first-person screenshot native** in ArcaneMP 1.18.0 (no
`screenshotBasic`, `saveScreenshot`, `Screenshot` global in the client
reference). The render-to-PNG options that actually exist:

| Native | What it does | Verdict |
| --- | --- | --- |
| `MapCapture.capture(req)` → `mapCaptured` event → `lastImage()` | Top-down orthographic **world render** around a point; PNG data URI for Web views; "stays on the player's machine" as a file, but `lastImage()` exposes the bytes | ✅ used |
| `Portrait.capture(req)` | Off-screen **avatar** portraits (face/bust/body) | avatar-only, not scene photos |
| `Camera.capture()` | Returns the live camera **view state** (pos/rot/lens) | no pixels |
| CEF canvas / DOM | Only the WebView itself could be rasterised | not the game scene |

Precedent in our stack: `academy-ui` uses `MapCapture` for its custom
minimap (name `academy_minimap`, size 512, extent 10000, `fog:false`), reads
`lastImage()` in the `mapCaptured` handler, and skips while `busy()`.

**Consequence, stated honestly:** a "photo" is a bird's-eye portrait of the
area around the photographer. With `yaw = player yaw` the top of the photo is
the direction the player faces; `extent` is the zoom (600 cm close-up …
6000 cm wide aerial). For a newspaper this is genuinely useful (grounds,
pitch, crowd from above) — and it is the only scene-PNG path the host offers.

## 2. Burst = moving photo

Shooting queues up to 4 captures sequentially:

1. camera UI hides (`cam:visibility`), capture #1 queued (unique name
   `adika_photo_<n>` — filters our `mapCaptured` results from other users of
   the shared native);
2. on each `mapCaptured` (busy-gated, ~300 ms apart): `lastImage(1.2 MB cap)`;
3. frames play back ~450–500 ms apart in gallery/newspaper `<img>` cycling —
   the "moving photograph" illusion without any video.

## 3. Storage

Server-side JSON (`data/photos.json`, atomic tmp+rename writes following the
`academy-animagus` precedent), keyed by online `player.id`:

```
{ "<playerId>": [ { photoId, ownerId, frames[], takenAt, x,y,z,yaw,extent } ] }
```

Caps: 24 photos/player (oldest dropped), ≤4 frames/photo, ≤1.5M chars/frame.
Client-side-only storage was rejected: newspapers need server access to embed
photos, and CEF local storage is not a durable cross-session store here.

## 4. Client UX

One WebView, three states: off / camera (vignette + reticle + shutter bar) /
gallery (grid → animated detail). `Space` shoot, `+`/`−`/wheel zoom, `G`
gallery, `Esc` back/close. Focus is held only while a mode is open; every
unavailable-native path degrades to a Hungarian `Game.notify` + log line.

## 5. Known limitations

- Top-down only (host constraint, see §1).
- `MapCapture` is host-shared: a burst briefly starves other captures
  (academy-ui minimap recapture skips while busy — by design there).
- Frame payloads travel client→server as data URIs (capped); very large
  scenes at extent 6000+ may exceed the frame cap and be dropped with a log.
- `data/photos.json` is the whole archive; no DB. Fine at RP-server scale.
