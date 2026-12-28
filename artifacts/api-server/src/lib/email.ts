import nodemailer from 'nodemailer';
import { logger } from './logger.js';

function createTransport() {
  const host = process.env['EMAIL_HOST'];
  const user = process.env['EMAIL_USER'];
  const pass = process.env['EMAIL_PASS'];

  if (!host || !user || !pass) {
    logger.warn('Email not configured (EMAIL_HOST / EMAIL_USER / EMAIL_PASS missing)');
    return null;
  }

  return nodemailer.createTransport({
    host,
    port: parseInt(process.env['EMAIL_PORT'] ?? '587', 10),
    secure: process.env['EMAIL_SECURE'] === 'true',
    auth: { user, pass },
  });
}

export async function sendPasswordReset(to: string, resetUrl: string): Promise<boolean> {
  const transport = createTransport();
  if (!transport) return false;

  const from = process.env['EMAIL_FROM'] ?? process.env['EMAIL_USER'] ?? 'noreply@grupoturbo.com';

  try {
    await transport.sendMail({
      from: `"Grupo Turbo" <${from}>`,
      to,
      subject: 'Redefinição de senha — Grupo Turbo',
      html: `
<!DOCTYPE html>
<html lang="pt-BR">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#0D0816;font-family:Poppins,Arial,sans-serif">
  <table width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;margin:40px auto;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.1);border-radius:20px;overflow:hidden">
    <tr>
      <td style="background:linear-gradient(135deg,#FF1A8C,#c4006e);padding:28px;text-align:center">
        <span style="font-size:1.5rem;font-weight:900;color:#fff;letter-spacing:-.02em">
          ⚡ Grupo<span style="opacity:.85">Turbo</span>
        </span>
      </td>
    </tr>
    <tr>
      <td style="padding:36px 32px;text-align:center">
        <div style="width:64px;height:64px;background:rgba(255,26,140,.12);border:1px solid rgba(255,26,140,.25);border-radius:50%;display:inline-flex;align-items:center;justify-content:center;font-size:1.8rem;margin-bottom:20px">🔐</div>
        <h2 style="color:#fff;font-size:1.25rem;font-weight:800;margin:0 0 10px">Redefinir sua senha</h2>
        <p style="color:rgba(255,255,255,.5);font-size:.9rem;line-height:1.6;margin:0 0 28px">
          Recebemos uma solicitação para redefinir a senha da sua conta.<br>
          Clique no botão abaixo para criar uma nova senha.
        </p>
        <a href="${resetUrl}" style="display:inline-block;background:linear-gradient(135deg,#FF1A8C,#c4006e);color:#fff;font-weight:700;font-size:1rem;padding:14px 36px;border-radius:12px;text-decoration:none;box-shadow:0 6px 24px rgba(255,26,140,.4)">
          Redefinir senha
        </a>
        <p style="color:rgba(255,255,255,.3);font-size:.75rem;margin:24px 0 0;line-height:1.5">
          Este link expira em <strong style="color:rgba(255,255,255,.45)">1 hora</strong>.<br>
          Se você não solicitou isso, ignore este email com segurança.
        </p>
      </td>
    </tr>
    <tr>
      <td style="padding:20px 32px;border-top:1px solid rgba(255,255,255,.06);text-align:center">
        <p style="color:rgba(255,255,255,.2);font-size:.72rem;margin:0">
          © Grupo Turbo — Automação WhatsApp para negócios
        </p>
      </td>
    </tr>
  </table>
</body>
</html>`,
    });
    logger.info({ to }, 'Password reset email sent');
    return true;
  } catch (err) {
    logger.error({ err, to }, 'Failed to send password reset email');
    return false;
  }
}

export function isEmailConfigured(): boolean {
  return !!(process.env['EMAIL_HOST'] && process.env['EMAIL_USER'] && process.env['EMAIL_PASS']);
}
