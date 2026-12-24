declare module "node:http" {
  export function createServer(handler: (req: any, res: any) => any): {
    listen(port: number, cb?: () => void): any;
  };
}

declare module "node:fs" {
  export function readFileSync(path: string, encoding: string): string;
  export function writeFileSync(path: string, data: string, encoding?: string): void;
  export function existsSync(path: string): boolean;
  export function mkdirSync(path: string, options?: { recursive?: boolean }): void;
}

declare module "node:path" {
  export function dirname(path: string): string;
}

declare module "node:sqlite" {
  export class DatabaseSync {
    constructor(path: string);
    prepare(sql: string): {
      run(...params: any[]): any;
      get(...params: any[]): any;
      all(...params: any[]): any[];
    };
    exec(sql: string): void;
    close(): void;
  }
}

declare module "node:net" {
  export function connect(options: any, cb?: () => void): any;
}

declare module "node:tls" {
  export function connect(options: any, cb?: () => void): any;
}

declare module "telegram" {
  export class TelegramClient {
    constructor(session: any, apiId: number, apiHash: string, options?: any);
    start(options: any): Promise<void>;
    connect(): Promise<void>;
    disconnect(): Promise<void>;
    addEventHandler(handler: any, event?: any): void;
    session: { save(): string };
  }
  export const sessions: {
    StringSession: new (str?: string) => any;
  };
}
