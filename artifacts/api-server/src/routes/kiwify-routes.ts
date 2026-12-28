import { Router, type Request, type Response } from 'express';
import { queryOne, queryRun } from '../lib/db.js';
import { logger } from '../lib/logger.js';

const router = Router();

const KIWIFY_CHECKOUT_URL = process.env['KIWIFY_CHECKOUT_URL'] ?? 'https://kiwify.app/ZoVSOab';

router.get('/subscribe/kiwify', (req: Request, res: Response) => {
  const url = new URL(KIWIFY_CHECKOUT_URL);
  if (req.session?.tenantEmail) {
    url.searchParams.set('email', req.session.tenantEmail);
  }
  res.redirect(url.toString());
});

router.post('/webhooks/kiwify', async (req: Request, res: Response) => {
  try {
    const token = process.env['KIWIFY_WEBHOOK_TOKEN'];
    if (token) {
      const incoming = (req.query['token'] as string) ?? (req.headers['x-kiwify-token'] as string) ?? '';
      if (incoming !== token) {
        logger.warn('Kiwify webhook: invalid token');
        res.status(401).json({ error: 'Invalid token' }); return;
      }
    }

    const body = req.body as Record<string, unknown>;
    const event = (body['webhook_event_type'] as string) ?? '';
    // Log only safe, non-PII fields — avoid logging customer personal data
    logger.info({ event, orderId: body['order_id'] }, 'Kiwify webhook received');

    if (event === 'order_approved' || event === 'order.approved') {
      const customer = body['customer'] as { email?: string; name?: string } | undefined;
      const email = customer?.email?.trim().toLowerCase();

      if (!email) {
        logger.warn({ body }, 'Kiwify webhook: no customer email');
        res.json({ ok: true, skipped: 'no email' }); return;
      }

      const tenant = await queryOne<{ id: number }>('SELECT id FROM tenants WHERE email = $1', [email]);
      if (!tenant) {
        logger.warn({ email }, 'Kiwify webhook: tenant not found');
        res.json({ ok: true, skipped: 'tenant not found' }); return;
      }

      const orderId = (body['order_id'] as string) ?? '';
      const endsAt = new Date(Date.now() + 31 * 24 * 60 * 60 * 1000).toISOString();
      await queryRun(
        "UPDATE tenants SET plan = 'pro', subscription_status = 'active', subscription_ends_at = $1, trial_started_at = NULL WHERE id = $2",
        [endsAt, tenant.id]
      );

      logger.info({ tenantId: tenant.id, email, orderId }, 'Kiwify: subscription activated');
      res.json({ ok: true, activated: email }); return;
    }

    if (
      event === 'order_refunded' || event === 'order.refunded' ||
      event === 'subscription_canceled' || event === 'subscription.canceled' ||
      event === 'order_chargeback' || event === 'order.chargeback'
    ) {
      const customer = body['customer'] as { email?: string } | undefined;
      const email = customer?.email?.trim().toLowerCase();
      if (email) {
        await queryRun("UPDATE tenants SET subscription_status = 'suspended' WHERE email = $1", [email]);
        logger.info({ email, event }, 'Kiwify: subscription suspended');
      }
      res.json({ ok: true }); return;
    }

    if (event === 'subscription_renewal' || event === 'subscription.renewal' || event === 'order_approved_recurring') {
      const customer = body['customer'] as { email?: string } | undefined;
      const email = customer?.email?.trim().toLowerCase();
      if (email) {
        const endsAt = new Date(Date.now() + 31 * 24 * 60 * 60 * 1000).toISOString();
        await queryRun(
          "UPDATE tenants SET subscription_status = 'active', subscription_ends_at = $1 WHERE email = $2",
          [endsAt, email]
        );
        logger.info({ email }, 'Kiwify: subscription renewed');
      }
      res.json({ ok: true }); return;
    }

    res.json({ ok: true, event });
  } catch (err) {
    logger.error({ err }, 'Kiwify webhook error');
    res.status(500).json({ error: 'Internal error' });
  }
});

router.get('/subscribe/success', (_req: Request, res: Response) => {
  res.render('subscribe-success', { title: 'Assinatura Confirmada' });
});

export { KIWIFY_CHECKOUT_URL };
export default router;
