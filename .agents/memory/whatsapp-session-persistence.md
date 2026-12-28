---
name: WhatsApp session persistence and auto-reconnect
description: Como garantir que a sessão WhatsApp sobreviva desconexões e redeploys
---

## Regra

O backup da sessão DEVE incluir o diretório `session/Default` COMPLETO, não apenas LocalStorage + Cookies.

**Why:** O WhatsApp Web usa ServiceWorker state e LevelDB databases para manter a autenticação. O backup antigo incluía apenas 11 caminhos individuais (Local Storage, Cookies, Session Storage, etc.), excluindo propositalmente o IndexedDB — mas na verdade o WhatsApp Web armazena credenciais críticas no LevelDB (`IndexedDB/leveldb/` dentro do profile Chromium), que fica dentro de `session/Default`. Sem isso, cada redeploy ou desconexão perdia a sessão e exigia re-escanear o QR.

**How to apply:**
- `AUTH_PATHS` em `session-backup.ts`: usar `['session/Default']` — backup completo do profile
- `restoreSession()`: extrai `session/Default` completo de volta — Chromium reautentica automaticamente
- `destroyClient()`: preservar `authMethod` e `pairingPhone` antes de resetar, para que a reconexão automática use o mesmo método
- `auth_failure`: adicionar auto-reconnect com setTimeout(15s) usando o mesmo método preservado

## Reconnect flow completo

1. Usuário conecta (QR ou Pairing Code) → `authenticated` → `ready` → backup após 30s
2. Servidor reinicia → `bootServices()` → `restoreSession()` extrai do DB → `initializeClient()` com `LocalAuth` → Chromium reautentica automaticamente
3. Se WhatsApp Web desconecta → evento `disconnected` → se `wasAuthenticated=true` e não manual → auto-reconnect em 30s
4. Se `auth_failure` → auto-reconnect em 15s (pode ser transient error do WhatsApp Web)

## Consequência prática

Antes: usuário tinha que re-escanear QR a cada reboot/redeploy.
Depois: uma vez conectado, a sessão persiste indefinidamente no PostgreSQL e se restaura automaticamente.
