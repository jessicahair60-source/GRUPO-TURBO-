---
name: Boot sequence
description: Ordem correta de inicialização: initSchema() → bootServices() → app.listen().
---

## Regra
`initSchema()` deve ser awaited **antes** de `bootServices()` (que chama `startScheduler()` + `initializeClient()`).

**Why:** O scheduler tenta fazer `query("SELECT * FROM tenants ...")` imediatamente ao ser iniciado. Se chamado antes das tabelas existirem → erro "relation does not exist". 

## Como aplicar
Em `index.ts`:
```
initSchema()
  .then(() => {
    bootServices();   // scheduler + WA auto-restore
    app.listen(port, ...);
  })
```

`bootServices()` é exportada de `app.ts`. O módulo `app.ts` não chama mais `startScheduler()` diretamente no nível de módulo.
