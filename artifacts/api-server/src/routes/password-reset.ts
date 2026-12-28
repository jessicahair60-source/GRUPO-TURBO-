import { Router, type Request, type Response } from 'express';
import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import { queryOne, queryRun } from '../lib/db.js';
import { sendPasswordReset, isEmailConfigured } from '../lib/email.js';
import { logger } from '../lib/logger.js';

// ── Rate limit for /forgot-password ───────────────────────────────────────
// Max 5 reset requests per IP per 10 minutes to prevent email flooding.
const RESET_MAX = 5;
const RESET_WINDOW_MS = 10 * 60 * 1000;
const resetRateMap = new Map<string, { count: number; until: number }>();

setInterval(() => {
  const now = Date.now();
  for (const [ip, e] of resetRateMap) {
    if (e.until < now) resetRateMap.delete(ip);
  }
}, 30 * 60 * 1000);

function checkResetRate(ip: string): boolean {
  const now = Date.now();
  let e = resetRateMap.get(ip);
  if (!e || e.until < now) {
    resetRateMap.set(ip, { count: 1, until: now + RESET_WINDOW_MS });
    return true;
  }
  if (e.count >= RESET_MAX) return false;
  e.count++;
  return true;
}

const router = Router();

function getResetBaseUrl(req: Request): string {
  const host = req.headers['x-forwarded-host'] as string ?? req.headers['host'] ?? 'localhost';
  const proto = req.headers['x-forwarded-proto'] as string ?? (req.secure ? 'https' : 'http');
  return `${proto}://${host}`;
}

router.get('/forgot-password', (_req: Request, res: Response) => {
  res.render('forgot-password', {
    title: 'Recuperar Senha',
    error: null, success: null,
    emailConfigured: isEmailConfigured(),
    ownerWhatsapp: process.env['OWNER_WHATSAPP'] ?? '',
  });
});

router.post('/forgot-password', async (req: Request, res: Response) => {
  const ip = (
    (req.headers['x-forwarded-for'] as string | undefined)?.split(',')[0]?.trim() ||
    req.socket.remoteAddress || 'unknown'
  );
  const { identifier } = req.body as { identifier?: string };

  const render = (error: string | null, success: string | null) => {
    res.render('forgot-password', {
      title: 'Recuperar Senha', error, success,
      emailConfigured: isEmailConfigured(),
      ownerWhatsapp: process.env['OWNER_WHATSAPP'] ?? '',
    });
  };

  if (!checkResetRate(ip)) {
    render('Muitas solicitações. Aguarde alguns minutos antes de tentar novamente.', null);
    return;
  }

  if (!identifier?.trim()) { render('Informe seu e-mail ou WhatsApp cadastrado.', null); return; }

  const clean = identifier.trim().toLowerCase();
  const digits = clean.replace(/\D/g, '');

  const tenant = await queryOne<{ id: number; email: string; name: string }>(
    'SELECT id, email, name FROM tenants WHERE email = $1 OR phone = $2',
    [clean, digits]
  );

  const successMsg = 'Se esse e-mail ou WhatsApp estiver cadastrado, você receberá um link em breve.';
  if (!tenant) { render(null, successMsg); return; }

  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + 3_600_000);

  await queryRun('DELETE FROM password_reset_tokens WHERE tenant_id = $1', [tenant.id]);
  await queryRun(
    'INSERT INTO password_reset_tokens (tenant_id, token, expires_at) VALUES ($1, $2, $3)',
    [tenant.id, token, expiresAt]
  );

  const baseUrl = getResetBaseUrl(req);
  const resetUrl = `${baseUrl}/reset-password/${token}`;
  const sent = await sendPasswordReset(tenant.email, resetUrl);
  if (!sent) logger.warn({ tenantId: tenant.id, resetUrl }, 'Email not sent — no SMTP config');

  render(null, successMsg);
});

router.get('/reset-password/:token', async (req: Request, res: Response) => {
  const { token } = req.params;
  const record = await queryOne<{ id: number; tenant_id: number }>(
    'SELECT id, tenant_id FROM password_reset_tokens WHERE token = $1 AND used = 0 AND expires_at > NOW()',
    [token]
  );
  if (!record) {
    res.render('reset-password', { title: 'Redefinir Senha', token: '', error: 'Link inválido ou expirado. Solicite um novo.', success: null });
    return;
  }
  res.render('reset-password', { title: 'Redefinir Senha', token, error: null, success: null });
});

router.post('/reset-password/:token', async (req: Request, res: Response) => {
  const { token } = req.params;
  const { password, confirm_password } = req.body as { password?: string; confirm_password?: string };

  const renderForm = (error: string | null, success: string | null) => {
    res.render('reset-password', { title: 'Redefinir Senha', token, error, success });
  };

  const record = await queryOne<{ id: number; tenant_id: number }>(
    'SELECT id, tenant_id FROM password_reset_tokens WHERE token = $1 AND used = 0 AND expires_at > NOW()',
    [token]
  );
  if (!record) { renderForm('Link inválido ou expirado. Solicite um novo.', null); return; }
  if (!password || password.length < 6) { renderForm('A senha precisa ter no mínimo 6 caracteres.', null); return; }
  if (password !== confirm_password) { renderForm('As senhas não coincidem.', null); return; }

  const hash = bcrypt.hashSync(password, 8);
  await queryRun('UPDATE tenants SET password_hash = $1 WHERE id = $2', [hash, record.tenant_id]);
  await queryRun('UPDATE password_reset_tokens SET used = 1 WHERE id = $1', [record.id]);

  logger.info({ tenantId: record.tenant_id }, 'Password reset successful');
  res.render('reset-password', { title: 'Redefinir Senha', token: '', error: null, success: 'Senha alterada com sucesso! Faça login com sua nova senha.' });
});

export default router;
