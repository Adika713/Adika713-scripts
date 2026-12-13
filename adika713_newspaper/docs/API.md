# adika713_newspaper — API reference

Server-side exports. Get them with:

```js
const Prophet = Imports.get("adika713_newspaper");
```

PascalCase names are the primary API. Lowercase aliases (`publishArticle`,
`listArticles`, `getArticle`, `deleteArticle`, `canWrite`) are registered.
`playerRef` accepts a player object or an online `player.id`.

## `PublishArticle(playerRef, def)` → `Promise<articleView | null>`

```js
await Prophet.PublishArticle(player, {
  title: "Tündérek támadják a pályát!",   // required, ≤120 chars
  body: "…",                              // required, ≤4000 chars
  photoId: "photo-…",                     // optional, must be the AUTHOR's
});
```

Flow: journalist gate (`CanWrite`) → text validation → if `photoId` given,
snapshot its frames from `adika713_camera` (`GetPhoto`) → persist to
`data/articles.json` (100-article cap) → chat broadcast to all online players
→ article-list refresh pushed to open clients. Returns the stored article
view (with frames) or `null` (denied/invalid; the player is told in chat).

## `ListArticles(limit?)` → article views, newest first

Default limit 12 (the open-payload size). Each view includes `frames[]`
(snapshot data URIs) so readers can animate the moving photo.

## `GetArticle(articleId)` → article view | `null`

## `DeleteArticle(articleId)` → `boolean`

Removes the article, persists, and pushes a refreshed list to open clients.

## `CanWrite(playerRef)` → `Promise<boolean>`

Journalist gate, in order:

1. `CONFIG.allowWriteForAll`;
2. occupation in `academy-menu/data/occupations.json` (keyed by lowercase
   nickname) containing one of `CONFIG.writeRoles`
   (`journalist` / `újságíró` / `daily prophet journalist`, case-insensitive);
3. active `hmp-jobs` employment (`status === "employed"`, `active !== false`)
   in job `CONFIG.journalistJobId` (default `"daily_prophet"`).

## Article view shape

```js
{
  articleId: "article-m3…-3",
  title: "…", body: "…",
  authorId: 42, authorName: "…",
  photoId: "photo-…" | null,     // provenance only; frames are a snapshot
  frameCount: 4,
  frames: ["data:image/png;base64,…", …],
  createdAt: 1765584000000,
}
```

## Client events

Client → server:

| Event | Payload |
| --- | --- |
| `adika713_newspaper:client:open` | `{ mode?: "read" \| "write" }` |
| `adika713_newspaper:client:publish` | `{ title, body, photoId? }` |

Server → client:

| Event | Payload |
| --- | --- |
| `adika713_newspaper:toggle` | `{ mode }` — from `/newspaper` |
| `adika713_newspaper:open` | `{ mode, selfId, canWrite, articles, myPhotos }` (`myPhotos` = author's camera gallery metadata + previews) |
| `adika713_newspaper:articles` | `{ articles }` — broadcast on publish/delete |
| `adika713_newspaper:published` | `{ article }` — to the author after publishing |

## Commands

| Command | Effect |
| --- | --- |
| `/newspaper` | Toggle newspaper in read mode |
| `/newspaper write` | Toggle newspaper in write mode (journalists) |

## Interconnections (all feature-detected)

- **`adika713_camera`**: `GetGallery` feeds the write-mode photo picker;
  `GetPhoto` snapshots frames at publish. Absent → text-only articles.
- **`academy-menu`**: occupations file for the writer gate (stock occupation
  value `"Daily Prophet Journalist"` matches by default).
- **`hmp-jobs`**: `employment.get(player, journalistJobId)` fallback gate.
- **Chat**: announcements use the `academy:chat:local` channel when present,
  falling back to `player.sendChat`.
