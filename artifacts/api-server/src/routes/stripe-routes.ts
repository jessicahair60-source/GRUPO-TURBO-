import { Router, type Request, type Response } from 'express';
import { queryOne, queryRun } from '../lib/db.js';
import { getStripeClient, getStripePriceId, isStripeConfigured, isWebhookConfigured } from '../lib/stripe.js';
import { logger } from '../lib/logger.js';
import type { Tenant } from '../lib/db.js';

const router = Router();

router.post('/webhooks/stripe', async (req: Request, res: Response) => {
  const webhookSecret = process.env['STRIPE_WEBHOOK_SECRET'];
  if (!webhookSecret) {
    logger.warn('STRIPE_WEBHOOK_SECRET not configured — rejecting webhook');
    res.status(400).json({ error: 'Webhook not configured' }); return;
  }

  const sig = req.headers['stripe-signature'] as string;
  if (!sig) { res.status(400).json({ error: 'Missing stripe-signature header' }); return; }

  let stripe: ReturnType<typeof getStripeClient>;
  try {
    stripe = getStripeClient();
  } catch {
    res.status(500).json({ error: 'Stripe not configured' }); return;
  }

  type StripeEvent = { type: string; data: { object: Record<string, unknown> } };
  let event: StripeEvent;
  try {
    event = stripe.webhooks.constructEvent(req.body as Buffer, sig, webhookSecret) as unknown as StripeEvent;
  } catch (err) {
    logger.warn({ err }, 'Stripe webhook signature verification failed');
    res.status(400).json({ error: 'Invalid signature' }); return;
  }

  try {
    switch (event.type) {
      case 'checkout.session.completed': {
        const session = event.data.object as { customer: string; subscription: string; metadata?: { tenant_id?: string } };
        const tenantId = session.metadata?.tenant_id ? parseInt(session.metadata.tenant_id, 10) : null;
        if (!tenantId) { logger.warn({ session }, 'checkout.session.completed: no tenant_id in metadata'); break; }
        let endsAt: string | null = null;
        try {
          const sub = await stripe.subscriptions.retrieve(session.subscription);
          endsAt = new Date((sub as unknown as { current_period_end: number }).current_period_end * 1000).toISOString();
        } catch { /* ignore */ }
        await queryRun(
          'UPDATE tenants SET stripe_customer_id = $1, stripe_subscription_id = $2, subscription_status = $3, subscription_ends_at = $4 WHERE id = $5',
          [session.customer, session.subscription, 'active', endsAt, tenantId]
        );
        logger.info({ tenantId, customerId: session.customer }, 'Subscription activated via checkout.session.completed');
        break;
      }
      case 'customer.subscription.updated': {
        const sub = event.data.object as { id: string; status: string; customer: string; current_period_end: number };
        const stripeToLocal: Record<string, string> = {
          active: 'active', trialing: 'active', past_due: 'past_due',
          canceled: 'suspended', unpaid: 'suspended', incomplete: 'pending',
          incomplete_expired: 'suspended', paused: 'suspended',
        };
        const localStatus = stripeToLocal[sub.status] ?? 'suspended';
        const endsAt = new Date(sub.current_period_end * 1000).toISOString();
        await queryRun(
          'UPDATE tenants SET subscription_status = $1, subscription_ends_at = $2 WHERE stripe_customer_id = $3',
          [localStatus, endsAt, sub.customer]
        );
        logger.info({ customerId: sub.customer, stripeStatus: sub.status, localStatus }, 'Subscription updated');
        break;
      }
      case 'customer.subscription.deleted': {
        const sub = event.data.object as { customer: string };
        await queryRun(
          'UPDATE tenants SET subscription_status = $1, stripe_subscription_id = NULL WHERE stripe_customer_id = $2',
          ['suspended', sub.customer]
        );
        logger.info({ customerId: sub.customer }, 'Subscription deleted → suspended');
        break;
      }
      case 'invoice.payment_failed': {
        const invoice = event.data.object as { customer: string };
        await queryRun('UPDATE tenants SET subscription_status = $1 WHERE stripe_customer_id = $2', ['past_due', invoice.customer]);
        logger.info({ customerId: invoice.customer }, 'Invoice payment failed → past_due');
        break;
      }
      default:
        logger.info({ type: event.type }, 'Unhandled Stripe event type');
    }
  } catch (err) {
    logger.error({ err, eventType: event.type }, 'Error handling Stripe webhook event');
    res.status(500).json({ error: 'Internal error' }); return;
  }

  res.json({ received: true });
});

router.get('/subscribe', async (req: Request, res: Response) => {
  const tid = req.session.tenantId;
  const tenant = tid
    ? await queryOne<{ subscription_status: string }>('SELECT subscription_status FROM tenants WHERE id = $1', [tid])
    : undefined;
  const subscriptionStatus = tenant?.subscription_status ?? 'pending';
  const stripeReady = isStripeConfigured();
  const message = (req.query['msg'] as string) ?? null;
  res.render('subscribe', { title: 'Ativar Assinatura', subscriptionStatus, stripeReady, message, error: null });
});

router.post('/subscribe/checkout', async (req: Request, res: Response) => {
  if (!req.session.tenantId) { res.redirect('/login'); return; }
  const tenantId = req.session.tenantId;

  if (!isStripeConfigured()) {
    res.redirect('/subscribe?msg=Stripe+não+configurado.+Contate+o+administrador.'); return;
  }

  const tenant = await queryOne<Tenant>('SELECT * FROM tenants WHERE id = $1', [tenantId]);
  if (!tenant) { res.redirect('/subscribe'); return; }

  try {
    const stripe = getStripeClient();
    const priceId = getStripePriceId();
    const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol;
    const host = (req.headers['x-forwarded-host'] as string) || req.get('host') || '';
    const baseUrl = `${proto}://${host}`;

    let customerId = tenant.stripe_customer_id;
    if (!customerId) {
      const customer = await stripe.customers.create({ email: tenant.email, name: tenant.name, metadata: { tenant_id: String(tenantId) } });
      customerId = customer.id;
      await queryRun('UPDATE tenants SET stripe_customer_id = $1 WHERE id = $2', [customerId, tenantId]);
    }

    const session = await stripe.checkout.sessions.create({
      customer: customerId,
      mode: 'subscription',
      line_items: [{ price: priceId, quantity: 1 }],
      success_url: `${baseUrl}/subscribe/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${baseUrl}/subscribe?msg=Pagamento+cancelado.`,
      metadata: { tenant_id: String(tenantId) },
      subscription_data: { metadata: { tenant_id: String(tenantId) } },
    });

    if (!session.url) { res.redirect('/subscribe?msg=Erro+ao+criar+sessão+de+pagamento.'); return; }
    res.redirect(session.url);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    logger.error({ err, tenantId }, 'Failed to create Stripe checkout session');
    res.redirect(`/subscribe?msg=${encodeURIComponent('Erro: ' + msg)}`);
  }
});

router.get('/subscribe/auto-checkout', async (req: Request, res: Response) => {
  if (!req.session.tenantId) { res.redirect('/login'); return; }
  if (!isStripeConfigured()) {
    res.redirect('/subscribe?msg=Pagamento+ainda+não+configurado.+Aguarde+ou+fale+com+o+suporte.'); return;
  }
  const tenantId = req.session.tenantId;
  const tenant = await queryOne<Tenant>('SELECT * FROM tenants WHERE id = $1', [tenantId]);
  if (!tenant) { res.redirect('/subscribe'); return; }
  try {
    const stripe = getStripeClient();
    const priceId = getStripePriceId();
    const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol;
    const host = (req.headers['x-forwarded-host'] as string) || req.get('host') || '';
    const baseUrl = `${proto}://${host}`;
    let customerId = tenant.stripe_customer_id;
    if (!customerId) {
      const customer = await stripe.customers.create({ email: tenant.email, name: tenant.name, metadata: { tenant_id: String(tenantId) } });
      customerId = customer.id;
      await queryRun('UPDATE tenants SET stripe_customer_id = $1 WHERE id = $2', [customerId, tenantId]);
    }
    const session = await stripe.checkout.sessions.create({
      customer: customerId,
      mode: 'subscription',
      line_items: [{ price: priceId, quantity: 1 }],
      success_url: `${baseUrl}/subscribe/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${baseUrl}/subscribe?msg=Pagamento+cancelado.`,
      metadata: { tenant_id: String(tenantId) },
      subscription_data: { metadata: { tenant_id: String(tenantId) } },
    });
    if (!session.url) { res.redirect('/subscribe?msg=Erro+ao+gerar+link+de+pagamento.'); return; }
    res.redirect(session.url);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    logger.error({ err, tenantId }, 'Auto-checkout failed');
    res.redirect(`/subscribe?msg=${encodeURIComponent('Erro: ' + msg)}`);
  }
});

router.get('/subscribe/success', (_req: Request, res: Response) => {
  res.render('subscribe-success', { title: 'Assinatura Confirmada' });
});

router.get('/subscribe/cancel', (_req: Request, res: Response) => {
  res.redirect('/subscribe?msg=Pagamento+cancelado.');
});

router.post('/settings/cancel-subscription', async (req: Request, res: Response) => {
  if (!req.session.tenantId) { res.redirect('/login'); return; }
  const tenant = await queryOne<{ stripe_subscription_id: string | null }>(
    'SELECT stripe_subscription_id FROM tenants WHERE id = $1', [req.session.tenantId]
  );
  if (!isStripeConfigured() || !tenant?.stripe_subscription_id) {
    const wa = process.env['OWNER_WHATSAPP'] ?? '';
    const msg = wa ? `Para+cancelar+fale+conosco+no+WhatsApp` : `Entre+em+contato+com+o+suporte+para+cancelar`;
    res.redirect(`/settings?error=${msg}`); return;
  }
  try {
    const stripe = getStripeClient();
    await stripe.subscriptions.update(tenant.stripe_subscription_id, { cancel_at_period_end: true });
    logger.info({ tenantId: req.session.tenantId }, 'Subscription set to cancel at period end');
    res.redirect('/settings?success=Assinatura+cancelada.+Você+continua+com+acesso+até+o+fim+do+período+pago.');
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    logger.error({ err }, 'Failed to cancel subscription');
    res.redirect(`/settings?error=${encodeURIComponent('Erro ao cancelar: ' + msg)}`);
  }
});

export default router;
