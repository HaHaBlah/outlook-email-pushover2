import type { Env } from "./worker";

export interface RunTriageOptions {
  dryRun?: boolean;
  settings?: Record<string, any>;
  to?: string;
  date?: string;
  now?: Date;
  invokeModel?: (env: Env, model: string, prompt: string) => Promise<any>;
  dispatchNotifications?: (env: Env, payload: {
    title: string;
    message: string;
    sound?: string;
    priority?: number;
    accountType?: string;
    reason?: string;
    summary?: string;
    sender?: string;
    subject?: string;
  }) => Promise<any>;
}

export interface TriageResult {
  is_urgent: boolean;
  account_type: "PERSONAL" | "WORK" | "AUTOMATED" | "OTHER";
  reason: string;
  summary: string;
  _meta: {
    model: string;
    provider: string;
    source: "ai" | "rule";
    matchedRule: { rule: string; pattern: string } | null;
    suppressedByQuietHours: boolean;
    dispatched: boolean;
    fallbackAttempts: number;
    durationMs: number;
    dispatch?: any;
  };
}

export interface ConfigModule {
  getOrInitToken: (env: Env | Record<string, any>, key: string) => Promise<string | null>;
  rotateToken: (env: Env | Record<string, any>, key: string) => Promise<string>;
  getConfiguredModels: (env: Env | Record<string, any>, settings?: Record<string, any> | null) => string[];
  parseModelList: (value: unknown) => string[];
}

export interface ParseEmailModule {
  parseEmail: (rawEmail: string | Record<string, any>, options?: { maxBodyLength?: number }) => Promise<{
    from?: string;
    to?: string;
    replyTo?: string;
    subject?: string;
    body?: string;
    date?: string;
    messageId?: string;
  }>;
}

export interface CloudflareProviderModule {
  invokeModel: (env: Env | Record<string, any>, model: string, prompt: string, options?: Record<string, any>) => Promise<any>;
}

export interface PushoverNotifierModule {
  sendPushover: (target: Record<string, any>, payload: {
    title?: string;
    message?: string;
    sound?: string;
    priority?: number;
  }) => Promise<any>;
}
