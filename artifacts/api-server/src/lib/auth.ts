import type { Request, Response, NextFunction } from 'express';
import { queryOne } from './db.js';
import { getTrialStatus, TRIAL_MAX_DISPATCHES } from './trial.js';

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  if (!req.session.tenantId) {
    if (req.path.startsWith('/api/')) {
      res.status(401).json({ error: 'Não autenticado.' });
    } else {
      res.redirect('/login');
    }
    return;
  }
  next();
}

export function redirectIfAuth(req: Request, res: Response, next: NextFunction): void {
  if (req.session.tenantId) {
    res.redirect('/dashboard');
    return;
  }
  next();
}

export function requireOwner(req: Request, res: Response, next: NextFunction): void {
  if (!req.session.tenantId) { res.redirect('/login'); return; }
  const ownerEmail = process.env['OWNER_EMAIL'] ?? '';
  if (!ownerEmail || req.session.tenantEmail !== ownerEmail) {
    res.redirect('/dashboard');
    return;
  }
  next();
}

export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (req.session.isAdmin) { next(); return; }

  const body = req.body as Record<string, string> | undefined;
  const secret = body?.['secret'];
  const adminSecret = process.env['ADMIN_SECRET'];

  if (!adminSecret) {
    res.status(503).send('Admin access not configured. Set the ADMIN_SECRET environment variable.');
    return;
  }

  if (secret && secret === adminSecret) {
    req.session.isAdmin = true;
    next();
    return;
  }

  res.status(403).render('admin-login', { error: secret ? 'Senha incorreta.' : null });
}

export function requireSubscription(req: Request, res: Response, next: NextFunction): void {
  const tenantId = req.session.tenantId;
  if (!tenantId) { next(); return; }

  if (req.path.startsWith('/subscribe')) {
    next();
    return;
  }

  (async () => {
    try {
      const tenant = await queryOne<{ subscription_status: string }>(
        'SELECT subscription_status FROM tenants WHERE id = $1',
        [tenantId]
      );

      if (!tenant || tenant.subscription_status === 'active') {
        next();
        return;
      }

      if (tenant.subscription_status === 'trial') {
        const trial = await getTrialStatus(tenantId);
        if (trial.active) { next(); return; }
        const msg = trial.expired
          ? 'Seu período de teste de 24 horas expirou. Assine o plano para continuar.'
          : `Você usou todas as ${TRIAL_MAX_DISPATCHES} mensagens do período de teste. Assine o plano para continuar.`;
        if (req.path.startsWith('/api/')) {
          res.status(402).json({ error: msg, subscriptionRequired: true, redirectTo: '/subscribe' });
          return;
        }
        res.redirect(`/subscribe?msg=${encodeURIComponent(msg)}&trial=expired`);
        return;
      }

      const msgMap: Record<string, string> = {
        pending: 'Sua conta está aguardando pagamento. Assine o plano para continuar.',
        past_due: 'Seu pagamento falhou. Renove sua assinatura para continuar usando o bot.',
        suspended: 'Sua assinatura está suspensa. Renove para reativar o acesso.',
      };
      const msg = msgMap[tenant.subscription_status] ?? 'Assinatura inativa. Renove para continuar.';

      if (req.path.startsWith('/api/')) {
        res.status(402).json({ error: msg, subscriptionRequired: true, redirectTo: '/subscribe' });
        return;
      }

      res.redirect(`/subscribe?msg=${encodeURIComponent(msg)}`);
    } catch {
      next();
    }
  })();
}
