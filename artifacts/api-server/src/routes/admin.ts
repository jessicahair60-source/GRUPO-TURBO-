import { Router, type Request, type Response } from 'express';
import bcrypt from 'bcryptjs';
import { query, queryOne, queryRun, insertDefaultSettings, getPool } from '../lib/db.js';
import { requireAdmin } from '../lib/auth.js';
import type { Tenant } from '../lib/db.js';
import { createBackup, listBackups, getBackupData, getLatestBackupData } from '../lib/backup.js';
import { getAuthenticatedTenantIds } from '../services/whatsapp.service.js';

const router = Router();

router.post('/admin/api/reset-password', async (req: Request, res: Response) => {
  const adminSecret = process.env['ADMIN_SECRET'];
  const provided = req.headers['x-admin-secret'] as string | undefined;
  if (!adminSecret || provided !== adminSecret) {
    res.status(403).json({ ok: false, error: 'Unauthorized' }); return;
  }
  const { id, password } = req.body as { id?: string; password?: string };
  if (!id || !password || password.length < 6) {
    res.status(400).json({ ok: false, error: 'id and password (min 6 chars) required' }); return;
  }
  const hash = bcrypt.hashSync(password, 8);
  const result = await queryRun('UPDATE tenants SET password_hash = $1 WHERE id = $2', [hash, Number(id)]);
  res.json({ ok: true, changes: result.rowCount });
});

router.get('/admin/login', (req: Request, res: Response) => {
  if (req.session.isAdmin) { res.redirect('/admin'); return; }
  res.render('admin-login', { error: null });
});

router.post('/admin/login', (req: Request, res: Response) => {
  const isAjax = req.headers['x-requested-with'] === 'XMLHttpRequest';
  const body = req.body as Record<string, string> | undefined;
  const secret = body?.['secret'];
  const adminSecret = process.env['ADMIN_SECRET'];
  if (!adminSecret) {
    if (isAjax) { res.json({ ok: false, error: 'Admin não configurado no servidor.' }); return; }
    res.status(503).send('Admin access not configured.'); return;
  }
  if (secret && secret === adminSecret) {
    req.session.isAdmin = true;
    if (isAjax) { res.json({ ok: true }); return; }
    res.redirect('/admin'); return;
  }
  if (isAjax) { res.json({ ok: false, error: 'Senha incorreta.' }); return; }
  res.status(403).render('admin-login', { error: 'Senha incorreta.' });
});

router.get('/admin', requireAdmin, async (_req: Request, res: Response) => {
  const tenants = await query<Omit<Tenant, 'password_hash'>>(
    'SELECT id, name, email, plan, subscription_status, stripe_customer_id, subscription_ends_at, created_at FROM tenants ORDER BY created_at DESC'
  );
  const enriched = await Promise.all(tenants.map(async (t) => {
    const [g, m, l] = await Promise.all([
      queryOne<{ c: number }>('SELECT COUNT(*)::int as c FROM groups WHERE tenant_id = $1', [t.id]),
      queryOne<{ c: number }>('SELECT COUNT(*)::int as c FROM messages WHERE tenant_id = $1', [t.id]),
      queryOne<{ c: number }>('SELECT COUNT(*)::int as c FROM logs WHERE tenant_id = $1', [t.id]),
    ]);
    return { ...t, groups: g?.c ?? 0, messages: m?.c ?? 0, logs: l?.c ?? 0 };
  }));
  const flash = _req.query['msg'] as string | undefined;
  const flashErr = _req.query['err'] as string | undefined;
  const proto = (_req.headers['x-forwarded-proto'] as string) || _req.protocol;
  const host  = (_req.headers['x-forwarded-host'] as string) || _req.get('host') || '';
  const baseUrl = `${proto}://${host}`;
  const salesUrl = `${baseUrl}/vendas`;
  res.render('admin', { title: 'Painel Admin', tenants: enriched, flash: flash ?? null, flashErr: flashErr ?? null, baseUrl, salesUrl });
});

router.post('/admin/tenant/create', requireAdmin, async (req: Request, res: Response) => {
  const isAjax = req.headers['x-requested-with'] === 'XMLHttpRequest';
  const { name, email, password } = req.body as { name?: string; email?: string; password?: string };
  if (!name?.trim() || !email?.trim() || !password || password.length < 6) {
    if (isAjax) { res.json({ ok: false, error: 'Preencha todos os campos (senha mín. 6 caracteres).' }); return; }
    res.redirect('/admin?err=' + encodeURIComponent('Preencha todos os campos (senha mín. 6 caracteres).')); return;
  }
  const norm = email.trim().toLowerCase();
  if (await queryOne('SELECT id FROM tenants WHERE email = $1', [norm])) {
    if (isAjax) { res.json({ ok: false, error: 'Esse e-mail já está cadastrado.' }); return; }
    res.redirect('/admin?err=' + encodeURIComponent('Esse e-mail já está cadastrado.')); return;
  }
  const hash = bcrypt.hashSync(password, 8);
  const result = await queryRun(
    "INSERT INTO tenants (name, email, password_hash, plan, subscription_status) VALUES ($1, $2, $3, 'active', 'active') RETURNING id",
    [name.trim(), norm, hash]
  );
  const tenantId = result.rows[0]?.['id'] as number;
  await insertDefaultSettings(tenantId);
  if (isAjax) { res.json({ ok: true, success: `Cliente "${name.trim()}" criado com sucesso!` }); return; }
  res.redirect('/admin?msg=' + encodeURIComponent(`Cliente "${name.trim()}" criado com sucesso!`));
});

router.post('/admin/tenant/:id/toggle', requireAdmin, async (req: Request, res: Response) => {
  const isAjax = req.headers['x-requested-with'] === 'XMLHttpRequest';
  const { id } = req.params as { id: string };
  const tenant = await queryOne<{ id: number; plan: string; subscription_status: string }>(
    'SELECT id, plan, subscription_status FROM tenants WHERE id = $1', [Number(id)]
  );
  if (!tenant) { if (isAjax) { res.json({ ok: false, error: 'Cliente não encontrado.' }); return; } res.redirect('/admin'); return; }
  const isActive = tenant.plan === 'active' && tenant.subscription_status === 'active';
  await queryRun('UPDATE tenants SET plan = $1, subscription_status = $2 WHERE id = $3',
    [isActive ? 'suspended' : 'active', isActive ? 'suspended' : 'active', Number(id)]);
  if (isAjax) { res.json({ ok: true, success: isActive ? 'Conta suspensa.' : 'Conta ativada!' }); return; }
  res.redirect('/admin?msg=' + encodeURIComponent(isActive ? 'Conta suspensa.' : 'Conta ativada!'));
});

router.post('/admin/tenant/:id/reset-password', requireAdmin, async (req: Request, res: Response) => {
  const isAjax = req.headers['x-requested-with'] === 'XMLHttpRequest';
  const { id } = req.params as { id: string };
  const { password } = req.body as { password?: string };
  if (!password || password.length < 6) {
    if (isAjax) { res.json({ ok: false, error: 'Senha deve ter no mínimo 6 caracteres.' }); return; }
    res.redirect('/admin?err=' + encodeURIComponent('Senha deve ter no mínimo 6 caracteres.')); return;
  }
  const hash = bcrypt.hashSync(password, 8);
  await queryRun('UPDATE tenants SET password_hash = $1 WHERE id = $2', [hash, Number(id)]);
  if (isAjax) { res.json({ ok: true, success: 'Senha redefinida com sucesso!' }); return; }
  res.redirect('/admin?msg=' + encodeURIComponent('Senha redefinida com sucesso!'));
});

router.post('/admin/tenant/:id/delete', requireAdmin, async (req: Request, res: Response) => {
  const isAjax = req.headers['x-requested-with'] === 'XMLHttpRequest';
  const { id } = req.params as { id: string };
  const tid = Number(id);
  const tenant = await queryOne<{ name: string }>('SELECT name FROM tenants WHERE id = $1', [tid]);
  // Cascade FKs automatically clean up: groups, messages, logs, settings,
  // rotation_state, member_modules, member_lessons, password_reset_tokens,
  // whatsapp_session_backups. Only need to delete the tenant itself.
  await queryRun('DELETE FROM tenants WHERE id = $1', [tid]);
  if (isAjax) { res.json({ ok: true, success: `Cliente "${tenant?.name ?? id}" removido.` }); return; }
  res.redirect('/admin?msg=' + encodeURIComponent(`Cliente "${tenant?.name ?? id}" removido.`));
});

router.get('/admin/clientes', requireAdmin, async (req: Request, res: Response) => {
  const tenants = await query<Omit<Tenant, 'password_hash'> & { phone: string | null; trial_dispatches: number }>(
    'SELECT id, name, email, phone, plan, subscription_status, subscription_ends_at, trial_started_at, trial_dispatches, created_at FROM tenants ORDER BY created_at DESC'
  );
  const now = new Date();
  const enriched = await Promise.all(tenants.map(async (t) => {
    const [g, m, l] = await Promise.all([
      queryOne<{ c: number }>('SELECT COUNT(*)::int as c FROM groups WHERE tenant_id = $1', [t.id]),
      queryOne<{ c: number }>('SELECT COUNT(*)::int as c FROM messages WHERE tenant_id = $1', [t.id]),
      queryOne<{ c: number }>('SELECT COUNT(*)::int as c FROM logs WHERE tenant_id = $1', [t.id]),
    ]);
    const trialExpiresAt = t.trial_started_at
      ? new Date(new Date(t.trial_started_at).getTime() + 24 * 3_600_000).toISOString()
      : null;
    const trialExpired = trialExpiresAt ? new Date(trialExpiresAt) < now : false;
    const subExpired = t.subscription_ends_at ? new Date(t.subscription_ends_at) < now : false;
    let displayStatus = t.subscription_status;
    if (displayStatus === 'active' && subExpired) displayStatus = 'vencido';
    if (displayStatus === 'trial' && trialExpired) displayStatus = 'trial_expired';
    return {
      ...t,
      groups: g?.c ?? 0, messages: m?.c ?? 0, logs: l?.c ?? 0,
      trialExpiresAt, trialExpired, subExpired, displayStatus,
    };
  }));

  // ── Dashboard stats ──────────────────────────────────────────────────
  const stats = {
    total:     enriched.length,
    active:    enriched.filter(t => t.subscription_status === 'active' && !t.subExpired).length,
    trial:     enriched.filter(t => t.subscription_status === 'trial' && !t.trialExpired).length,
    vencido:   enriched.filter(t => (t.subscription_status === 'active' && t.subExpired) || t.subscription_status === 'past_due').length,
    blocked:   enriched.filter(t => t.subscription_status === 'suspended').length,
    pending:   enriched.filter(t => t.subscription_status === 'pending').length,
    trialExpired: enriched.filter(t => t.subscription_status === 'trial' && t.trialExpired).length,
  };
  const revenueMonthly = stats.active * 99.90;
  const revenueAnnual  = revenueMonthly * 12;
  const conversionBase = stats.active + stats.trial + stats.trialExpired;
  const conversionRate = conversionBase > 0 ? Math.round((stats.active / conversionBase) * 100) : 0;

  const flash    = req.query['msg']  as string | undefined;
  const flashErr = req.query['err']  as string | undefined;
  const filter   = (req.query['filter'] as string | undefined) || 'all';
  const search   = (req.query['q']      as string | undefined) || '';
  res.render('admin-clientes', {
    title: 'Clientes', tenants: enriched,
    flash: flash ?? null, flashErr: flashErr ?? null,
    filter, search,
    stats, revenueMonthly, revenueAnnual, conversionRate,
  });
});

router.post('/admin/tenant/:id/activate', requireAdmin, async (req: Request, res: Response) => {
  const isAjax = req.headers['x-requested-with'] === 'XMLHttpRequest';
  const { id } = req.params as { id: string };
  const { ends_at } = req.body as { ends_at?: string };
  const endsAt = ends_at || (() => {
    const d = new Date(); d.setMonth(d.getMonth() + 1); return d.toISOString().substring(0, 10);
  })();
  await queryRun(
    "UPDATE tenants SET plan = 'active', subscription_status = 'active', subscription_ends_at = $1 WHERE id = $2",
    [endsAt, Number(id)]
  );
  if (isAjax) { res.json({ ok: true, success: 'Conta ativada com sucesso!' }); return; }
  res.redirect('/admin/clientes?msg=' + encodeURIComponent('Conta ativada com sucesso!'));
});

router.post('/admin/tenant/:id/block', requireAdmin, async (req: Request, res: Response) => {
  const isAjax = req.headers['x-requested-with'] === 'XMLHttpRequest';
  const { id } = req.params as { id: string };
  await queryRun(
    "UPDATE tenants SET plan = 'suspended', subscription_status = 'suspended' WHERE id = $1",
    [Number(id)]
  );
  if (isAjax) { res.json({ ok: true, success: 'Conta bloqueada.' }); return; }
  res.redirect('/admin/clientes?msg=' + encodeURIComponent('Conta bloqueada.'));
});

router.post('/admin/tenant/:id/cancel', requireAdmin, async (req: Request, res: Response) => {
  const isAjax = req.headers['x-requested-with'] === 'XMLHttpRequest';
  const { id } = req.params as { id: string };
  await queryRun(
    "UPDATE tenants SET subscription_status = 'pending', subscription_ends_at = NULL WHERE id = $1",
    [Number(id)]
  );
  if (isAjax) { res.json({ ok: true, success: 'Assinatura cancelada.' }); return; }
  res.redirect('/admin/clientes?msg=' + encodeURIComponent('Assinatura cancelada.'));
});

router.post('/admin/tenant/:id/extend', requireAdmin, async (req: Request, res: Response) => {
  const isAjax = req.headers['x-requested-with'] === 'XMLHttpRequest';
  const { id } = req.params as { id: string };
  const { ends_at } = req.body as { ends_at?: string };
  if (!ends_at) {
    if (isAjax) { res.json({ ok: false, error: 'Informe a data de vencimento.' }); return; }
    res.redirect('/admin/clientes?err=' + encodeURIComponent('Informe a data de vencimento.')); return;
  }
  await queryRun(
    "UPDATE tenants SET subscription_status = 'active', plan = 'active', subscription_ends_at = $1 WHERE id = $2",
    [ends_at, Number(id)]
  );
  if (isAjax) { res.json({ ok: true, success: 'Assinatura renovada com sucesso!' }); return; }
  res.redirect('/admin/clientes?msg=' + encodeURIComponent('Assinatura renovada com sucesso!'));
});

router.post('/admin/logout', (req: Request, res: Response) => {
  const isAjax = req.headers['x-requested-with'] === 'XMLHttpRequest';
  req.session.isAdmin = false;
  if (isAjax) { res.json({ ok: true }); return; }
  res.redirect('/dashboard');
});

// ── /admin/custos — cost, usage & scaling analysis ────────────────────────
router.get('/admin/custos', requireAdmin, async (_req: Request, res: Response) => {
  // ── Constants (edit these to match your actual costs) ──────────────────
  const PLAN_PRICE  = 99.90;  // R$/mês por assinatura ativa
  const PAY_RATE    = 0.80;   // 80% dos clientes pagando (desconta trial/churn)

  // ── Scaling model constants (MEASURED on this server) ──────────────────
  // App Node.js RSS medido:     175 MB
  // WA Chromium/sessão medido:  455 MB (main + renderer Chromium)
  // WA em disco/tenant:          99 MB
  // Backup WA comprimido em DB:  79 KB/tenant
  // Uploads média/cliente:       26 MB
  // PostgreSQL atual (1 tenant):  8 MB
  const APP_BASE_MB  = 175;   // RAM base do processo Node.js (medido)
  const WA_PER_MB    = 455;   // RAM por sessão WA Chromium (medido)
  const WA_CONCUR    = 0.70;  // fração com WA ativo simultaneamente (est.)
  const CPU_BASE     = 0.15;  // vCPU base (load avg medido)
  const CPU_PER_WA   = 0.03;  // vCPU por sessão WA ativa
  const DB_MB_TENANT = 5;     // crescimento BD/cliente/mês (MB, estimado)
  const DISK_MB_CLI  = 125;   // armazenamento/cliente: WA disk 99MB + uploads 26MB

  // ── VPS pricing tiers (R$/mês, baseado em Hetzner/Vultr/DigitalOcean) ─
  // Mais barato que Replit Autoscale para cargas pesadas
  const infraByRAM: Array<{ gb: number; brl: number; label: string; note: string }> = [
    { gb: 4,   brl: 230,   label: '4 GB VPS',        note: 'Replit atual ou VPS CX22' },
    { gb: 8,   brl: 420,   label: '8 GB VPS',        note: 'Hetzner CX32 / DO 8 GB' },
    { gb: 16,  brl: 780,   label: '16 GB VPS',       note: 'Hetzner CX42 / DO 16 GB' },
    { gb: 32,  brl: 1500,  label: '32 GB VPS',       note: 'Hetzner CX52 / DO 32 GB' },
    { gb: 64,  brl: 3100,  label: '64 GB VPS',       note: 'Hetzner CCX43 / AWS c6g' },
    { gb: 128, brl: 6200,  label: '2× 64 GB + LB',  note: 'Multi-servidor necessário' },
    { gb: 256, brl: 12500, label: '4× 64 GB + LB',  note: 'Cluster horizontal' },
    { gb: 512, brl: 25000, label: 'Cluster k8s',     note: 'Kubernetes + autoscale' },
  ];

  function pickInfra(ramMB: number): { brl: number; label: string; note: string; ramGB: number } {
    const ramGB = ramMB / 1024;
    const tier = infraByRAM.find(t => t.gb >= ramGB) ?? infraByRAM[infraByRAM.length - 1]!;
    return { brl: tier.brl, label: tier.label, note: tier.note, ramGB: tier.gb };
  }

  // ── Itemized cost model per client at each scale ───────────────────────
  function itemizedCosts(clients: number) {
    const waActive     = Math.round(clients * WA_CONCUR);
    const ramMB        = APP_BASE_MB + waActive * WA_PER_MB;
    const cpuVcpu      = CPU_BASE + waActive * CPU_PER_WA;
    const infra        = pickInfra(ramMB);

    // RAM: dominant cost — WA session share per client
    // VPS pricing: ~R$26/GB-month (780/30GB for 16 GB tier)
    const ramBrlPerGB  = infra.brl / Math.max(infra.ramGB, 1);
    const ramPerClient = (WA_PER_MB / 1024) * ramBrlPerGB;       // WA RAM share

    // CPU: proportional share of vCPU cost (~R$80/vCPU-month)
    const cpuTotal     = cpuVcpu * 80;
    const cpuPerClient = cpuTotal / clients;

    // PostgreSQL: Neon free ≤ 0.5 GB, Pro ~R$98 for ≤ 10 GB
    const dbGBTotal    = (clients * DB_MB_TENANT) / 1024;
    const pgCost       = dbGBTotal <= 0.5 ? 0 : dbGBTotal <= 10 ? 98 : 98 + (dbGBTotal - 10) * 15;
    const pgPerClient  = pgCost / clients;

    // Storage: uploads (26 MB) + WA disk (99 MB) = 125 MB/client
    // Object storage R$0.12/GB/month (S3-compatible)
    const diskTotalGB  = (clients * DISK_MB_CLI) / 1024;
    const diskCost     = diskTotalGB * 0.12;
    const diskPerClient = diskCost / clients;

    // Backups: 79 KB/client compressed → negligible, R$0.01/client
    const backupPerClient = 0.01;

    // Network: ~30 MB/month/client outbound (WA msgs + API)
    // R$0.05/GB → 0.030 GB × R$0.05 = R$0.0015/client → arredondado R$0.05
    const netPerClient = 0.05;

    // Base overhead: fixed costs / clients (CDN, SSL, monitoring, etc.)
    const overhead     = 50; // R$/mês fixo independente de clientes
    const overheadPerClient = overhead / clients;

    const costPerClient = ramPerClient + cpuPerClient + pgPerClient +
                          diskPerClient + backupPerClient + netPerClient + overheadPerClient;
    const totalInfra    = infra.brl + pgCost + diskCost + overhead;
    const paying        = Math.round(clients * PAY_RATE);
    const revenue       = paying * PLAN_PRICE;
    const profit        = revenue - totalInfra;
    const margin        = revenue > 0 ? (profit / revenue) * 100 : 0;
    const replitOk      = ramMB <= 3800 && cpuVcpu <= 1.5; // ~3.8 GB livre / 2 vCPU
    const dbMB          = clients * DB_MB_TENANT;

    return {
      clients, waActive, ramMB, cpuVcpu, dbMB,
      infra, totalInfra, paying, revenue, profit, margin, replitOk,
      // itemized per-client costs
      item: {
        ram:      ramPerClient,
        cpu:      cpuPerClient,
        pg:       pgPerClient,
        disk:     diskPerClient,
        backup:   backupPerClient,
        net:      netPerClient,
        overhead: overheadPerClient,
        total:    costPerClient,
      },
    };
  }

  const scaleSims = [10, 50, 100, 500, 1000].map(itemizedCosts);

  // Current infra cost (for existing tenant display)
  const INFRA_COST = scaleSims[0]!.totalInfra; // use 10-client estimate as current base

  // ── Real-time system metrics ───────────────────────────────────────────
  const os = await import('os');
  const sysMemTotalMB = Math.round(os.totalmem() / 1048576);
  const sysMemFreeMB  = Math.round(os.freemem() / 1048576);
  const sysMemUsedMB  = sysMemTotalMB - sysMemFreeMB;
  const procMemMB     = Math.round(process.memoryUsage().rss / 1048576);
  const loadAvg       = os.loadavg();
  const cpuCores      = os.cpus().length;
  const loadPct       = Math.min(100, Math.round((loadAvg[0]! / cpuCores) * 100));

  // ── Per-tenant usage data ──────────────────────────────────────────────
  const tenants = await query<Omit<Tenant, 'password_hash'>>(
    'SELECT id, name, email, plan, subscription_status, created_at FROM tenants ORDER BY id'
  );

  const connectedSet = new Set(getAuthenticatedTenantIds());

  const enriched = await Promise.all(tenants.map(async (t) => {
    const [grp, msg, logs30d, logsTotal, backupRow, dbSizeRow] = await Promise.all([
      queryOne<{ c: number }>('SELECT COUNT(*)::int AS c FROM groups WHERE tenant_id = $1', [t.id]),
      queryOne<{ c: number }>('SELECT COUNT(*)::int AS c FROM messages WHERE tenant_id = $1', [t.id]),
      queryOne<{ c: number }>('SELECT COUNT(*)::int AS c FROM logs WHERE tenant_id = $1 AND sent_at > NOW() - INTERVAL \'30 days\'', [t.id]),
      queryOne<{ c: number }>('SELECT COUNT(*)::int AS c FROM logs WHERE tenant_id = $1', [t.id]),
      queryOne<{ size_bytes: number }>('SELECT COALESCE(size_bytes, 0) AS size_bytes FROM whatsapp_session_backups WHERE tenant_id = $1', [t.id]),
      getPool().query<{ db_bytes: string }>(
        `SELECT (
          (SELECT COUNT(*) FROM logs     WHERE tenant_id = $1) * 480 +
          (SELECT COUNT(*) FROM messages WHERE tenant_id = $1) * 200 +
          (SELECT COUNT(*) FROM groups   WHERE tenant_id = $1) * 160 +
          (SELECT COUNT(*) FROM settings WHERE tenant_id = $1) * 120
        )::bigint AS db_bytes`, [t.id]
      ),
    ]);

    const groups      = grp?.c ?? 0;
    const messages    = msg?.c ?? 0;
    const msgs30d     = logs30d?.c ?? 0;
    const logsAll     = logsTotal?.c ?? 0;
    const backupBytes = backupRow?.size_bytes ?? 0;
    const dbBytes     = Number(dbSizeRow.rows[0]?.['db_bytes'] ?? 0);
    const waConnected = connectedSet.has(t.id) ? 1 : 0;
    const ramEstMB    = waConnected ? WA_PER_MB + (APP_BASE_MB / Math.max(tenants.length, 1)) : APP_BASE_MB / Math.max(tenants.length, 1);

    const resourceScore =
      msgs30d * 0.1 +
      groups  * 2   +
      waConnected * 20 +
      (dbBytes / 1024) * 0.05 +
      (backupBytes / 1024) * 0.02;

    const isActive = t.subscription_status === 'active';
    const revenue  = isActive ? PLAN_PRICE : 0;

    return { ...t, groups, messages, msgs30d, logsAll, waConnected, dbBytes, backupBytes, resourceScore, revenue, ramEstMB };
  }));

  const n          = Math.max(tenants.length, 1);
  const totalScore = enriched.reduce((s, t) => s + t.resourceScore, 0) || 1;

  const withCost = enriched.map((t) => {
    const fixedShare    = (INFRA_COST * 0.4) / n;
    const variableShare = (INFRA_COST * 0.6) * (t.resourceScore / totalScore);
    const cost   = fixedShare + variableShare;
    const profit = t.revenue - cost;
    return { ...t, cost, profit };
  });

  const totalRevenue = withCost.reduce((s, t) => s + t.revenue, 0);
  const totalCost    = INFRA_COST;
  const totalProfit  = totalRevenue - totalCost;
  const totalMsgs30d = withCost.reduce((s, t) => s + t.msgs30d, 0);
  const totalDbBytes = withCost.reduce((s, t) => s + t.dbBytes, 0);
  const totalBkBytes = withCost.reduce((s, t) => s + t.backupBytes, 0);
  const byScore      = [...withCost].sort((a, b) => b.resourceScore - a.resourceScore);

  res.render('admin-custos', {
    title: 'Custos & Uso',
    tenants: byScore,
    INFRA_COST, PLAN_PRICE,
    totalRevenue, totalCost, totalProfit,
    totalMsgs30d, totalDbBytes, totalBkBytes, n,
    // system health
    sysMemTotalMB, sysMemFreeMB, sysMemUsedMB, procMemMB,
    loadAvg, cpuCores, loadPct,
    waConnected: connectedSet.size,
    // scaling simulation
    scaleSims,
    // model constants (for display)
    APP_BASE_MB, WA_PER_MB, WA_CONCUR, CPU_BASE, CPU_PER_WA, DB_MB_TENANT, DISK_MB_CLI, PAY_RATE,
  });
});

// ── Backup endpoints ──────────────────────────────────────────────────────────

router.get('/admin/backups', requireAdmin, async (req: Request, res: Response) => {
  const backups = await listBackups();
  const q = req.query as Record<string, string>;
  res.render('admin-backups', { backups, msg: q['msg'] ?? '', err: q['err'] ?? '' });
});

router.post('/admin/backups/create', requireAdmin, async (_req: Request, res: Response) => {
  try {
    const id = await createBackup('manual');
    res.redirect('/admin/backups?msg=' + encodeURIComponent('Backup #' + id + ' criado com sucesso!'));
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    res.redirect('/admin/backups?err=' + encodeURIComponent(msg));
  }
});

router.get('/admin/backups/latest/download', requireAdmin, async (_req: Request, res: Response) => {
  const result = await getLatestBackupData();
  if (!result) {
    res.status(404).send('Nenhum backup disponível. Crie um backup primeiro.'); return;
  }
  const filename = `grupoturbo-backup-latest-${new Date().toISOString().slice(0, 10)}.json`;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(result.data);
});

router.get('/admin/backups/:id/download', requireAdmin, async (req: Request, res: Response) => {
  const id = Number((req.params as { id: string }).id);
  const data = await getBackupData(id);
  if (!data) {
    res.status(404).send('Backup não encontrado.'); return;
  }
  const filename = `grupoturbo-backup-${id}-${new Date().toISOString().slice(0, 10)}.json`;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(data);
});

export default router;
