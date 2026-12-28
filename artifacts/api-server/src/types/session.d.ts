import 'express-session';

declare module 'express-session' {
  interface SessionData {
    tenantId?: number;
    tenantName?: string;
    tenantEmail?: string;
    isAdmin?: boolean;
  }
}
