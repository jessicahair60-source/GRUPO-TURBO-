---
name: EJS template literal JS escaping
description: Backslash sequences inside browser-side JS that is wrapped in a Node.js template literal (const body = `...`) get processed by Node.js, silently breaking the browser script.
---

## The Rule
Any browser-side JavaScript inside an EJS file that uses `const body = \`...\`` as the body wrapper must DOUBLE all backslashes that appear in JavaScript string literals.

## Why
Node.js evaluates the template literal before sending HTML to the browser. This means:
- `\n` in a JS string → actual newline character in output → SyntaxError in browser (multi-line string literal)
- `\.` in a regex → `.` (less strict but valid)
- `\\n` → `\n` in output (correct)

The entire `<script>` block silently fails to parse — no functions get defined. The HTML renders fine (elements exist in DOM) but `typeof window.openNewMsg` returns `"undefined"`.

## How to Apply
- When editing JS inside messages.ejs (or any EJS file using the `const body = \`...\`` pattern), escape all `\n`, `\t`, `\r` etc. inside string literals as `\\n`, `\\t`, `\\r`.
- The problematic line was: `alert('...\\n' + err.message)` — had to be `\\\\n` in raw EJS source (renders as `\\n` in output → `\n` in browser JS).
- To verify: render the page, extract the `<script>` block, run `node --check` on it.
