---
name: EJS nested tag rule
description: Using <%= %> EJS tags inside const body = `...` template literal breaks EJS parser with "Could not find matching close tag" 500 error.
---

## Rule
Inside `const body = \`...\`` (the pattern used in messages.ejs and other views to build HTML before passing to layout), **NEVER** use `<%= expr %>` or `<%- expr %>` EJS output tags.

**Why:** EJS parses `<% %>` tags before executing JavaScript. When the parser sees the outer `<% const body = \`...\` %>` block, it scans for the matching `%>`. If there's a nested `<%= ... %>` inside, EJS sees its `%>` as the close of the outer block, breaking the template with "Could not find matching close tag for <%".

**How to apply:** Use JavaScript template literal interpolation instead:
- ❌ WRONG: `<script src="/js/app.js?v=<%= locals.buildVersion %>"></script>`
- ✅ CORRECT: `<script src="/js/app.js?v=${locals.buildVersion || 1}"></script>`

Variables from EJS scope (`locals`, `messages`, `groups`, etc.) are all available as JS variables inside the template literal block.
