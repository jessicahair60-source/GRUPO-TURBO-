# Grupo Turbo

WhatsApp Bot com automação de mensagens para grupos + Área de Membros (plataforma de cursos/aulas).

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — run the API server (port 8080)
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- Required env: `DATABASE_URL` — Postgres connection string
- Required env: `ADMIN_SECRET` — password for admin panel access

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- API: Express 5, EJS templates
- DB: PostgreSQL (Neon)
- Auth: session-based (req.session.isAdmin via ADMIN_SECRET)
- UI: Bootstrap 5, Bootstrap Icons, Poppins font, pink/rose theme (#FF1A8C / #FF4FA3)

## Where things live

- **DB schema**: `artifacts/api-server/src/lib/db.ts` — all tables including member_modules, member_lessons
- **API routes**: `artifacts/api-server/src/routes/member-routes.ts` — Área de Membros admin + client routes
- **Admin views**: `artifacts/api-server/src/views/admin-members.ejs`, `admin-members-lessons.ejs`
- **Client views**: `artifacts/api-server/src/views/member-area.ejs`, `member-module.ejs`
- **Auth**: `artifacts/api-server/src/lib/auth.ts` — requireAuth middleware
- **App entry**: `artifacts/api-server/src/app.ts` — express static, uploads auth middleware
- **Route registration**: `artifacts/api-server/src/routes/index.ts` — all router.use() calls

## Architecture decisions

- **EJS CRITICAL**: Never use `\n`, `\t`, `\r` inside JS string literals within backtick `const body = \`...\`` blocks in EJS — Node.js processes them as real newlines, breaking the `<script>` block. Use `\\n` etc.
- **No nested backticks** in EJS scriptlets. Also no TypeScript `as X` casts in EJS.
- **Uploads**: stored on local filesystem in `/uploads` (256MB limit), served via authenticated express.static middleware at `/uploads`.
- **SQL**: uses `$1, $2` placeholders. INSERT ... ON CONFLICT DO NOTHING for upserts.
- **Member area**: Admin can create modules, add lessons (upload video or URL), reorder via drag-and-drop. Clients view via `/area-de-membros` and `/area-de-membros/:id`.

## Product

- **Mensagens**: Criar, editar, agendar e enviar mensagens para grupos de WhatsApp
- **Grupos**: Importar e gerenciar grupos de WhatsApp
- **Agendamento**: Agendar mensagens para horários específicos
- **Relatórios**: Logs de envio com estatísticas
- **Área de Membros**: Plataforma de cursos — admin cria módulos e aulas, clientes assistem vídeos
- **Admin**: Painel de administração para gerenciar clientes, custos, backups e conteúdo

## User preferences

- Pink/rose theme (#FF1A8C accent, #FF4FA3 secondary)
- Poppins font family
- Dark mode UI
- Portuguese (pt-BR) language

## Gotchas

- EJS `\n` in template literals breaks the entire `<script>` block — always use `\\n`.
- Uploads are served with auth middleware at `/uploads` — not public.
- Admin panel requires `ADMIN_SECRET` env var.
- Test user: teste.wizard@grupoturbo.test / teste123
