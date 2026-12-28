import { Store } from 'express-session';

export class SqliteSessionStore extends Store {
  constructor() {
    super();
  }

  get(sid: string, cb: (err: any, session?: any) => void): void {
    cb(null, null);
  }

  set(sid: string, session: any, cb?: (err?: any) => void): void {
    cb?.();
  }

  destroy(sid: string, cb?: (err?: any) => void): void {
    cb?.();
  }
}
