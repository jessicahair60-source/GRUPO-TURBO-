import 'express-session';

declare module 'express-session' {
  interface SessionData {
    isAdmin?: boolean;
    username?: string;
  }
}

declare module 'whatsapp-web.js' {
  import { EventEmitter } from 'events';

  export interface ClientOptions {
    authStrategy?: LocalAuth;
    puppeteer?: {
      args?: string[];
      executablePath?: string;
      headless?: boolean;
    };
    webVersionCache?: {
      type?: string;
      path?: string;
    };
  }

  export interface Message {
    id: { id: string };
    from: string;
    body: string;
    timestamp: number;
  }

  export interface Chat {
    id: { _serialized: string };
    name: string;
    isGroup: boolean;
  }

  export class LocalAuth {
    constructor(options?: { dataPath?: string; clientId?: string });
  }

  export class Client extends EventEmitter {
    constructor(options: ClientOptions);
    initialize(): Promise<void>;
    destroy(): Promise<void>;
    sendMessage(chatId: string, message: string): Promise<Message>;
    getChats(): Promise<Chat[]>;
    info: { wid: { user: string }; pushname: string } | null;
  }
}
