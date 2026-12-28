import Stripe from 'stripe';

export function getStripeClient(): Stripe {
  const key = process.env['STRIPE_SECRET_KEY'];
  if (!key) throw new Error('STRIPE_SECRET_KEY não configurado. Adicione a variável de ambiente nas configurações do Replit.');
  return new Stripe(key);
}

export function getStripePriceId(): string {
  const priceId = process.env['STRIPE_PRICE_ID'];
  if (!priceId) throw new Error('STRIPE_PRICE_ID não configurado. Adicione o ID do preço Stripe nas variáveis de ambiente.');
  return priceId;
}

export function isStripeConfigured(): boolean {
  return !!(process.env['STRIPE_SECRET_KEY'] && process.env['STRIPE_PRICE_ID']);
}

export function isWebhookConfigured(): boolean {
  return !!process.env['STRIPE_WEBHOOK_SECRET'];
}
