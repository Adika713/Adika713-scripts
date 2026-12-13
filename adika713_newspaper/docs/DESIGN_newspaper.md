# DESIGN — adika713_newspaper (v1.0.0)

The Daily Prophet: player-written parchment newspaper with burst-photo
embeds. Author: Adika713. ArcaneMP 1.18.0. Player-facing text Hungarian;
code/API English. Companion resource: `adika713_camera` (see its
`docs/DESIGN_camera.md` for the screenshot-natives research this builds on).

## 1. Data model (server, persisted)

```
Article {
  articleId: "article-<n>", title, body,
  authorId, authorName,
  photoId: string|null,          // provenance (camera gallery)
  frames: [dataURI],             // SNAPSHOT copy taken at publish time
  createdAt: epoch ms,
}
```

Stored as a JSON array in `data/articles.json` (atomic tmp+rename writes,
`academy-animagus` precedent), capped at 100 articles (oldest dropped).
Snapshot semantics are deliberate: deleting the source gallery photo never
breaks a published story's moving photo.

## 2. Writer gate

`CanWrite` (async) resolves in order: `CONFIG.allowWriteForAll` → occupation
match in `academy-menu/data/occupations.json` (lowercase nickname key;
`writeRoles` default `journalist` / `újságíró` /
`daily prophet journalist` — the stock occupation value is
`"Daily Prophet Journalist"`) → active `hmp-jobs` employment in the
`daily_prophet` job. All probes are feature-detected; failure = read-only.

## 3. Publish flow

UI form → `client:publish` → server validates (title ≤120, body ≤4000,
control chars stripped) → camera snapshot via `GetPhoto` (owned photos only)
→ persist → `sayAll` chat announcement ("Megjelent a Daily Prophet új
száma: … /newspaper") → `articles` broadcast refreshes every open reader.

## 4. Reading experience

One parchment WebView: masthead + dateline, article list column, reading
pane. The embedded "moving photo" is the camera burst replayed — an `<img>`
whose `src` cycles the snapshot frames every 500 ms. Write mode swaps the
reading pane for title/body/photo-picker (own gallery thumbnails) in the
same sheet.

## 5. Known limitations

- Photos are whatever `adika713_camera` captured: top-down `MapCapture`
  portraits (host has no first-person screenshot native).
- Payload weight: open pushes the newest 12 articles **with frames**; a
  photo-heavy 100-article archive is tens of MB of JSON. Tuning knobs:
  `CONFIG.maxArticles`, `CONFIG.openPayloadArticles`.
- No editing/deleting UI in v1 (exports exist for staff tooling:
  `DeleteArticle`); no comments/reactions.
