import { Router, type Request, type Response } from 'express';
import { requireAuth, requireSubscription } from '../lib/auth.js';
import healthRouter from './health.js';
import authRouter from './auth.js';
import adminRouter from './admin.js';
import dashboardRouter from './dashboard.js';
import groupsRouter from './groups.js';
import messagesRouter from './messages.js';
import settingsRouter from './settings.js';
import logsRouter from './logs.js';
import whatsappRouter, { whatsappWebhookRouter } from './whatsapp-routes.js';
import stripeRouter from './stripe-routes.js';
import kiwifyRouter from './kiwify-routes.js';
import passwordResetRouter from './password-reset.js';
import memberRouter from './member-routes.js';

const router = Router();

router.get('/', (req: Request, res: Response) => {
  if ((req.session as any)?.tenantId) {
    return res.redirect('/dashboard');
  }
  res.render('landing', { title: 'Grupo Turbo', ownerWhatsapp: process.env['OWNER_WHATSAPP'] ?? '' });
});

router.get('/vendas', (_req: Request, res: Response) => {
  res.render('landing', { title: 'Grupo Turbo', ownerWhatsapp: process.env['OWNER_WHATSAPP'] ?? '' });
});

router.use('/api', healthRouter);
router.use('/', authRouter);
router.use('/', adminRouter);
router.use('/', passwordResetRouter);
router.use('/', stripeRouter);
router.use('/', kiwifyRouter);
router.use('/', whatsappWebhookRouter);

router.use(requireAuth);
router.use(requireSubscription);

router.use('/', dashboardRouter);
router.use('/', groupsRouter);
router.use('/', messagesRouter);
router.use('/', settingsRouter);
router.use('/', logsRouter);
router.use('/', whatsappRouter);
router.use('/', memberRouter);

export default router;
