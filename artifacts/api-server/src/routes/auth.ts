import { Router, type Request, type Response } from 'express';
import bcrypt from 'bcryptjs';
import { query, queryOne, queryRun, insertDefaultSettings } from '../lib/db.js';
import { redirectIfAuth } from '../lib/auth.js';
import { logger } from '../lib/logger.js';
import type { Tenant } from '../lib/db.js';

const router = Router();

function cleanPhone(raw: string | undefined): string {
  return (raw || '').replace(/\D/g, '');
}

function getClientIp(req: Request): string {
  return (
    (req.headers['x-forwarded-for'] as string | undefined)?.split(',')[0]?.trim() ||
    req.socket.remoteAddress ||
    'unknown'
  );
}

// ── Brute-force protection for login ──────────────────────────────────────
// In-memory rate limit: max 10 failed attempts per IP per 15 minutes.
// Successful login clears the counter for that IP.
const MAX_LOGIN_FAILS = 10;
const LOGIN_WINDOW_MS = 15 * 60 * 1000; // 15 min

interface RateEntry { fails: number; blockedUntil: number }
const loginFailMap = new Map<string, RateEntry>();

// Clean up expired entries every hour to prevent memory growth
setInterval(() => {
  const now = Date.now();
  for (const [ip, e] of loginFailMap) {
    if (e.blockedUntil < now) loginFailMap.delete(ip);
  }
}, 60 * 60 * 1000);

function recordLoginFail(ip: string): { blocked: boolean; remainingMs: number } {
  const now = Date.now();
  let e = loginFailMap.get(ip);
  if (!e || e.blockedUntil < now) {
    e = { fails: 1, blockedUntil: now + LOGIN_WINDOW_MS };
    loginFailMap.set(ip, e);
  } else {
    e.fails++;
    if (e.fails >= MAX_LOGIN_FAILS) {
      e.blockedUntil = now + LOGIN_WINDOW_MS; // extend block on new fails
      return { blocked: true, remainingMs: e.blockedUntil - now };
    }
  }
  return { blocked: e.fails >= MAX_LOGIN_FAILS, remainingMs: e.blockedUntil - now };
}

function isLoginBlocked(ip: string): { blocked: boolean; remainingMs: number } {
  const e = loginFailMap.get(ip);
  if (!e) return { blocked: false, remainingMs: 0 };
  const now = Date.now();
  if (e.fails >= MAX_LOGIN_FAILS && e.blockedUntil > now) {
    return { blocked: true, remainingMs: e.blockedUntil - now };
  }
  return { blocked: false, remainingMs: 0 };
}

function clearLoginFails(ip: string): void {
  loginFailMap.delete(ip);
}

router.get('/login', redirectIfAuth, (_req: Request, res: Response) => {
  res.render('login', { error: null });
});

router.post('/login', redirectIfAuth, async (req: Request, res: Response) => {
  const ip = getClientIp(req);

  // Check if IP is currently blocked
  const { blocked, remainingMs } = isLoginBlocked(ip);
  if (blocked) {
    const minutes = Math.ceil(remainingMs / 60_000);
    res.render('login', {
      error: `Muitas tentativas incorretas. Tente novamente em ${minutes} minuto${minutes !== 1 ? 's' : ''}.`,
    });
    return;
  }

  const { phone, password } = req.body as { phone?: string; password?: string };
  if (!phone || !password) {
    res.render('login', { error: 'Preencha WhatsApp e senha.' });
    return;
  }
  const digits = cleanPhone(phone);

  let tenant = digits
    ? await queryOne<Tenant>('SELECT * FROM tenants WHERE phone = $1', [digits])
    : undefined;

  if (!tenant) {
    tenant = await queryOne<Tenant>('SELECT * FROM tenants WHERE email = $1', [phone.trim().toLowerCase()]);
  }

  if (!tenant || !bcrypt.compareSync(password, tenant.password_hash)) {
    const result = recordLoginFail(ip);
    const attemptsLeft = Math.max(0, MAX_LOGIN_FAILS - (loginFailMap.get(ip)?.fails ?? 0));
    logger.warn({ ip, attemptsLeft }, 'Failed login attempt');
    if (result.blocked) {
      res.render('login', { error: 'Conta bloqueada temporariamente por segurança. Tente novamente em 15 minutos.' });
    } else {
      res.render('login', { error: 'WhatsApp ou senha incorretos.' });
    }
    return;
  }
  if (tenant.plan === 'suspended' || tenant.subscription_status === 'suspended') {
    res.render('login', { error: 'Conta suspensa. Entre em contato com o suporte.' });
    return;
  }

  clearLoginFails(ip);
  req.session.tenantId = tenant.id;
  req.session.tenantName = tenant.name;
  req.session.tenantEmail = tenant.email;
  if (process.env['OWNER_EMAIL'] && tenant.email === process.env['OWNER_EMAIL']) {
    req.session.isAdmin = true;
  }

  // Start trial clock on first login if not started yet
  if (tenant.subscription_status === 'trial' && !tenant.trial_started_at) {
    await queryRun('UPDATE tenants SET trial_started_at = NOW() WHERE id = $1', [tenant.id]).catch(() => {});
  }

  res.redirect('/dashboard');
});

router.get('/signup', redirectIfAuth, (_req: Request, res: Response) => {
  res.render('signup', { error: null });
});

const IP_TRIAL_LIMIT = 2;
const IP_TRIAL_WINDOW_HOURS = 48;

router.post('/signup', redirectIfAuth, async (req: Request, res: Response) => {
  const { name, phone, email, password, confirm_password } = req.body as {
    name?: string; phone?: string; email?: string; password?: string; confirm_password?: string;
  };

  const digits = cleanPhone(phone);
  const emailClean = email?.trim().toLowerCase() ?? '';

  if (!name?.trim() || !digits || !emailClean || !password) {
    res.render('signup', { error: 'Preencha todos os campos.' }); return;
  }
  if (digits.length < 10) {
    res.render('signup', { error: 'Informe um número de WhatsApp válido (com DDD).' }); return;
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailClean)) {
    res.render('signup', { error: 'Informe um e-mail válido.' }); return;
  }
  if (password.length < 6) {
    res.render('signup', { error: 'A senha precisa ter no mínimo 6 caracteres.' }); return;
  }
  if (password !== confirm_password) {
    res.render('signup', { error: 'As senhas não coincidem.' }); return;
  }

  const clientIp = (
    (req.headers['x-forwarded-for'] as string | undefined)?.split(',')[0]?.trim() ||
    req.socket.remoteAddress ||
    'unknown'
  );

  const recentRow = await queryOne<{ c: number }>(
    `SELECT COUNT(*)::int as c FROM signup_rate WHERE ip = $1 AND created_at > NOW() - INTERVAL '${IP_TRIAL_WINDOW_HOURS} hours'`,
    [clientIp]
  );
  if ((recentRow?.c ?? 0) >= IP_TRIAL_LIMIT) {
    res.render('signup', {
      error: `Limite de cadastros atingido para esta rede. Tente novamente em ${IP_TRIAL_WINDOW_HOURS} horas ou entre em contato com o suporte.`,
    });
    return;
  }

  const existingPhone = await queryOne('SELECT id FROM tenants WHERE phone = $1', [digits]);
  if (existingPhone) {
    res.render('signup', { error: 'Este WhatsApp já possui uma conta. Faça login ou entre em contato com o suporte.' });
    return;
  }
  const existingEmail = await queryOne('SELECT id FROM tenants WHERE email = $1', [emailClean]);
  if (existingEmail) {
    res.render('signup', { error: 'Este e-mail já está cadastrado. Faça login ou use outro e-mail.' });
    return;
  }

  const hash = bcrypt.hashSync(password, 12);
  const result = await queryRun(
    "INSERT INTO tenants (name, email, phone, password_hash, plan, subscription_status) VALUES ($1, $2, $3, $4, 'trial', 'trial') RETURNING id",
    [name.trim(), emailClean, digits, hash]
  );
  const tenantId = result.rows[0]?.['id'] as number;
  await insertDefaultSettings(tenantId);

  await queryRun('INSERT INTO signup_rate (ip, phone) VALUES ($1, $2)', [clientIp, digits]);

  req.session.tenantId = tenantId;
  req.session.tenantName = name.trim();
  req.session.tenantEmail = emailClean;
  res.redirect('/dashboard');
});

router.post('/logout', (req: Request, res: Response) => {
  req.session.destroy(() => {
    res.redirect('/login');
  });
});

export default router;
