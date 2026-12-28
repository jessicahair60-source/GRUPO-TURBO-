---
name: EJS Nested Backtick Bug
description: Critical rule about EJS template syntax in this project
---

## Rule
Never use nested backtick template literals (backtick inside backtick) or TypeScript `as X` casts inside EJS `<% %>` scriptlet blocks.

**Why:** The EJS parser (used server-side) does not understand TypeScript syntax or nested template literals. Using them causes a 500 Internal Server Error on render.

**How to apply:** When building HTML strings inside EJS scriptlet blocks, always use string concatenation with `+` and single/double quotes. The outer `\`...\`` template literal (wrapping the whole `body` variable) is fine; only the *inner* ones (inside map callbacks, ternary expressions, etc.) must be converted.

Pattern used throughout this project:
```ejs
<% const body = `...static HTML...`; %>
<%- include('layout', { title, body }) %>
```
Inside that outer template literal, any dynamic concatenation must use `+`:
```js
// WRONG (causes 500):
return `<div>${value}</div>`

// CORRECT:
return '<div>' + value + '</div>'
```

Files fixed: dashboard.ejs, groups.ejs, logs.ejs, messages.ejs
