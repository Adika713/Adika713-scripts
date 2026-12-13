# adika713_newspaper

**The Daily Prophet for ArcaneMP (HogwartsMP) — a player-written newspaper with moving photos.**

Journalists write articles, attach a burst "moving photo" from their
`adika713_camera` gallery, and publish: every online player gets the news in
chat, and readers open a parchment newspaper where the photo cycles frame by
frame — just like the real thing.

```js
const Prophet = Imports.get("adika713_newspaper");

// Publish programmatically (journalist gate applies):
await Prophet.PublishArticle(player, {
  title: "Dementorok a pálya felett!",
  body: "…",
  photoId: "photo-m3x…-12",     // optional; from the author's camera gallery
});
```

- ArcaneMP **1.18.0** · optional interconnection: `adika713_camera` (photo embeds), `academy-menu` / `hmp-jobs` (journalist gate) — all feature-detected
- Author: **Adika713** · Licence: **MIT**
- Player-facing text is Hungarian; code and API are English.

## Features

- **Reading mode** — a parchment newspaper sheet: masthead ("The Daily
  Prophet"), dated dateline, latest-articles column, and the selected article
  with byline, body and its **animated burst photo** (frames cycle every
  500 ms). Photo-less articles render cleanly without one.
- **Write mode (journalists only)** — title, body, and a photo picker fed by
  your own `adika713_camera` gallery thumbnails. Publishing broadcasts a chat
  announcement to all online players and refreshes open newspapers.
- **Snapshot embeds** — at publish time the article copies the chosen photo's
  frames, so the story keeps its moving photo even if you later delete it
  from your gallery.
- **Persistent archive** — articles live in `data/articles.json` (last 100
  kept), surviving restarts.

## Who may write?

Publishing is gated by `CanWrite(player)`, checked in this order:

1. `CONFIG.allowWriteForAll` (default **false** — flip on only for demos);
2. an occupation containing a journalist role — read from `academy-menu`'s
   `data/occupations.json` and matched against `CONFIG.writeRoles`
   (`journalist`, `újságíró`, `daily prophet journalist`). Grant it in-game
   with `/setrole <name> Újságíró` (academy-menu admin command);
3. an active `hmp-jobs` employment in the `daily_prophet` job
   (`CONFIG.journalistJobId`).

Everyone can read.

## Installation

1. (Recommended) Install `adika713_camera` first for moving photos.
2. Copy the `adika713_newspaper` folder into your server's `resources/`:

   ```
   ArcaneMPServer/
     resources/
       adika713_newspaper/   <- this resource
   ```

3. Restart the server. ArcaneMP auto-discovers resources in `resources/` —
   **no `server.cfg` / `server.json` entries are needed**.

## Quick test

```
/newspaper          (open the paper, read mode)
/newspaper write    (open in write mode — journalists only)
```

To try writing right away, set `allowWriteForAll: true` in
`server/main.js` (`CONFIG`) temporarily, or `/setrole <yourname> Újságíró`
staff-side. Take a photo first with `/camera` in `adika713_camera` so the
picker has something to attach.

## Commands

| Command | Description |
| --- | --- |
| `/newspaper` | Toggle the newspaper (read mode) |
| `/newspaper write` | Toggle the newspaper in write mode |

## API

Server-side exports via ArcaneMP Framework imports:

```js
const Prophet = Imports.get("adika713_newspaper");
```

| Export | Description |
| --- | --- |
| `PublishArticle(playerRef, { title, body, photoId? })` | **Async.** Validates, journalist-gates, snapshots the photo (if any), persists, broadcasts. Returns the article view or `null` |
| `ListArticles(limit?)` | Newest-first article views (incl. frames); `limit` defaults to 12 |
| `GetArticle(articleId)` | One article view (incl. frames) or `null` |
| `DeleteArticle(articleId)` | Remove an article → `boolean` (broadcasts refresh) |
| `CanWrite(playerRef)` | **Async.** Journalist gate → `Promise<boolean>` |

Lowercase aliases (`publishArticle`, `listArticles`, `getArticle`,
`deleteArticle`, `canWrite`) are registered too.

Article shape:

```js
{
  articleId: "article-…", title: "…", body: "…",
  authorId: 42, authorName: "…",
  photoId: "photo-…" | null,          // source gallery photo (provenance)
  frameCount: 4,
  frames: ["data:image/png;base64,…"], // snapshot copies — animate these
  createdAt: 1765…,
}
```

Full reference: **[docs/API.md](docs/API.md)**.

## How it works

- **Server** owns the archive (`data/articles.json`, atomic writes) and the
  journalist gate. On publish it pulls the author's photo via
  `adika713_camera`'s `GetPhoto` export (feature-detected), copies the frames
  into the article, announces in chat to everyone online, and pushes the
  refreshed article list to open newspaper clients.
- **Client** is one parchment WebView. Read mode animates the selected
  article's frames with a plain `<img>` swap timer (500 ms) — the burst from
  the camera, replayed. Write mode collects title/body/chosen gallery photo
  and sends one publish action.

## Limitations

- **Photo-less without the camera** — if `adika713_camera` is absent (or the
  photo isn't the author's), articles publish text-only and the loss is
  logged. Photos are still top-down `MapCapture` portraits (see the camera
  resource's design doc).
- **Frame weight** — articles carry up to 4 PNG frames each; the open payload
  ships the newest 12 articles. At 100 kept articles the JSON can reach tens
  of MB with photo-heavy stories — trim `maxArticles` or the archive on busy
  servers.
- **Gate sources are best-effort** — occupation-file and hmp-jobs probes are
  feature-detected; on a bare server set `allowWriteForAll: true` or install
  `academy-menu`/`hmp-jobs`.

## Project layout

```
adika713_newspaper/
  package.json      ArcaneMP manifest (author, client/server scripts, exports)
  server/main.js    article archive (fs), journalist gate, publish/broadcast, /newspaper
  client/main.js    WebView bridge (toggle/focus, open/published forwarding)
  client/ui/        parchment read view (animated photo) + write form with photo picker
  docs/API.md       full API reference
  docs/DESIGN_newspaper.md   design notes
  README.md
  LICENSE           MIT
```

## Licence

MIT — see [LICENSE](LICENSE). Free for personal and commercial projects;
attribution appreciated.
