---
name: SequenceBuilder blocks display pattern
description: How to correctly display and edit messages created with SequenceBuilder (blocks-based) in cards and edit modal.
---

## Rule
Messages created via SequenceBuilder are stored with `content=''` and `blocks=JSON` in the DB. Never use `m.content` alone to display card titles, search terms, or edit modal content.

## How to apply
- In EJS server-side helpers, use `blockText(m)` to extract first text block content.
- In card thumbnail logic, add `blockFirstMedia(m)` fallback after legacy `media_paths` checks.
- In edit modal: show `editBlocksSection` (SequenceBuilder) when `m.blocks` exists; show `editLegacySection` (textarea) otherwise.
- `editSB` initialized with `{ namespace: 'edit', skipInitialBlock: true }` — `loadBlocks(blocks)` called in `openEdit()`.
- `submitEdit()` uses `editSB.appendToFormData(fd)` for blocks mode; sends to `/messages/:id/edit` via AJAX with `x-requested-with` header.

## Why
The SequenceBuilder architecture intentionally stores content in `blocks` column and leaves `content=''`. All display and edit paths must be aware of this split.

## DOM sync guard
`getBlocksMeta()` and `hasContent()` in sequence-builder.js sync from DOM textarea before reading `b.content` — protects against paste/autofill/iOS keyboard events not firing `input`.

## iOS file picker
`setType()` does NOT call `fi.click()` — it destroys the tapped element via `_render()`, breaking iOS Safari user gesture context. The `<label for="sb_file_ID">` handles file picker natively on all platforms.
