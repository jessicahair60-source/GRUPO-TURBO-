---
name: Grupo Turbo AJAX pattern
description: How AJAX + toast notifications work across this app — the established pattern every route must follow.
---

## The pattern

Every POST route must check for AJAX and return JSON:

```ts
const isAjax = req.headers['x-requested-with'] === 'XMLHttpRequest';
// ... do work ...
if (isAjax) { res.json({ ok: true, success: 'Done!' }); return; }
res.redirect('/page'); // fallback for non-JS
```

Error case:
```ts
if (isAjax) { res.json({ ok: false, error: 'Something went wrong.' }); return; }
```

## Global JS files (loaded in layout.ejs and admin.ejs)

- `/js/toast.js` — `window.GTToast` with `.success()`, `.error()`, `.info()`, `.warning()`, `.dismiss()`
- `/js/ajax-forms.js` — intercepts all POST forms, sends with `X-Requested-With: XMLHttpRequest`, shows toast, reloads after 1.2s on success

## Static JS for pages with complex scripts

- `/js/messages-page.js` — all messages-page JS (moved out of EJS template literal to avoid backslash processing)

## Special cases

- `bulkAction()` in groups.ejs calls `fetch()` directly (bypasses ajax-forms.js) because the form is submitted programmatically
- WhatsApp initialize/restart/disconnect return JSON on AJAX and redirect otherwise — page reloads after toast to show new QR/status
- admin.ejs and groups.ejs both have inline scripts that read `?msg=` and `?err=` URL params and show GTToast, then clean the URL via `history.replaceState`

**Why:** EJS template literals (`const body = \`...\``) process backslash escapes. Any `\n`, `\/`, `\*`, `\s` in JS code inside those template literals gets corrupted. Always move complex JS to static files in `/public/js/`.
