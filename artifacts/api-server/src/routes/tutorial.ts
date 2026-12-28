import { Router, type Request, type Response } from 'express';

const router = Router();

router.get('/tutorial', (req: Request, res: Response) => {
  const videoUrl = `https://${process.env.REPLIT_DEV_DOMAIN}/__mockup/preview/GrupoTurboVideo`;
  res.render('tutorial', { title: 'Tutorial', videoUrl });
});

export default router;
