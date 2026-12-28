---
name: EJS-safe patterns for dashboard.ejs
description: Rules for writing safe EJS in dashboard.ejs which uses a large backtick template literal for the body string
---

The dashboard.ejs wraps all HTML inside `const body = \`...\`` inside one big `<% %>` scriptlet.

**Rules:**
- Never use nested backtick template literals inside the scriptlet (causes JS syntax errors)
- Use `var` not `const`/`let` for EJS-local variables (avoids re-declaration errors on hot reload)
- Build dynamic HTML strings with string concatenation (`+`) not template literals
- Pre-compute HTML strings as `var` before the `const body = \`...\`` line, then interpolate with `${varName}`
- TypeScript `as X` casts are not valid in EJS — use plain JS

**Example pattern for trial banner:**
```javascript
var trialHtml = '';
if (condition) {
  trialHtml = '<div class="x">' + someVar + '</div>';
}
const body = `...${trialHtml}...`;
```

**Why:** dashboard.ejs uses a single giant `<% %>` block wrapping a backtick template. Nested backticks break JS parsing.
