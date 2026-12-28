---
name: WhatsApp client.initialize() bloqueio e timeout
description: Por que initializeClient() travava eternamente e como foi corrigido
---

## Regra

Nunca usar `await initializeClient(...)` em rotas Express — usar `void` (fire-and-forget).

**Why:** `client.initialize()` no whatsapp-web.js chama `page.goto(url, { timeout: 0 })` internamente — sem timeout. Se web.whatsapp.com demorar, trava para sempre. O route HTTP ficava bloqueado por 10-150s, a ajax-forms.js ficava com spinner eterno, e o browser nunca recarregava para abrir SSE.

**How to apply:**
- Rotas: `void initializeClient(...)` — responde imediatamente, init em background
- Restart: `await destroyClient(tid)` + `setTimeout(() => void initializeClient(tid), 1000)` — destroy é rápido (seguro), reinit é background
- Service: `Promise.race([client.initialize(), timeout(150s)])` — safety net se o CDN do WhatsApp ficar lento

## Comportamento confirmado (logs)

`client.initialize()` RETORNA depois que QR é emitido (~10s no Replit).
Sequência real: PASSO1→PASSO2→PASSO3→PASSO4(QR)→PASSO5(SSE)→PASSO3(retornou).
