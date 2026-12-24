import type { Env } from "./worker";
export type { Env };

export interface TenantContext {
  orgId: string;
  userId: string;
  accountId: string;
}

export interface SenderIdentity {
  id: string;
  handle: string;
  displayName: string;
  address: string;
}

export interface MessageEnvelope {
  id?: string;
  messageId?: string;
  source?: {
    kind: "email" | "chat" | "event" | "notification";
    provider: string;
  };
  accountId?: string;
  conversation?: {
    id: string;
    type: "email" | "dm" | "group" | "channel" | "broadcast";
    name?: string;
  };
  threadId?: string;
  inReplyTo?: string;
  sender?: SenderIdentity | string;
  from?: string;
  to?: string;
  cc?: string;
  replyTo?: string;
  subject?: string;
  headers?: Record<string, any>;
  date?: string;
  labels?: string[];
  bodyText?: string;
  body?: string;
  bodyHtml?: string;
  quotedMessage?: { sender?: string; text: string; messageId?: string } | null;
  attachmentsMeta?: Array<{ name: string; mimeType: string; durationSec?: number; sizeBytes?: number }>;
  signals?: {
    isDirectMessage?: boolean;
    mentionsMe?: boolean;
    isReplyToMe?: boolean;
    isSystemEvent?: boolean;
    attachmentTypes?: string[];
  };
  batchMode?: "immediate" | "buffered";
  tenant?: Partial<TenantContext> | string;
}

export interface EnvelopeBatch {
  kind: "batch";
  key?: string;
  tenant?: TenantContext;
  accountId?: string;
  source?: { kind: "email" | "chat" | "event" | "notification"; provider: string };
  conversation?: { id: string; type: "email" | "dm" | "group" | "channel" | "broadcast"; name?: string };
  messages: MessageEnvelope[];
  contextMessages?: MessageEnvelope[];
  reason?: string;
  flushedAt?: string;
}

export interface PromptCategory {
  id: string;
  label: string;
  priority: number;
  notify: "always" | "if_urgent" | "never";
  enabled?: boolean;
  quietHoursOverride?: boolean;
  promptGuidance: string;
  targetFilter?: {
    targetIds?: string[];
    sound?: string;
    priority?: number;
    accountTypes?: string[];
  } | null;
}

export interface PromptProfile {
  id?: string;
  name?: string;
  categories: PromptCategory[];
}

export interface DedupeStore {
  has: (scope: any) => Promise<boolean>;
  mark: (scope: any, ttlMs?: number) => Promise<void>;
  checkAndMark: (scope: any, ttlMs?: number) => Promise<boolean>;
  delete: (scope: any) => Promise<void>;
}

export interface SyncCursorStore {
  getCursor: (scope: any) => Promise<Record<string, any> | null>;
  setCursor: (scope: any, cursor: Record<string, any>) => Promise<Record<string, any>>;
  deleteCursor: (scope: any) => Promise<void>;
}

export interface ConversationBuffer {
  ingest: (envelope: MessageEnvelope, options?: Record<string, any>) => Promise<any>;
  flush: (key: string, options?: { reason?: string }) => Promise<any>;
  flushDue: (atMs?: number) => Promise<any[]>;
  flushAll: (reason?: string) => Promise<any[]>;
  shouldSuppressAlert: (key: string, priority?: number, atMs?: number) => {
    suppressed: boolean;
    escalated: boolean;
    lastAlertedAt: number | null;
    lastAlertPriority: number | null;
  };
  recordAlert: (key: string, priority?: number, atMs?: number) => void;
  getState: (key: string) => any;
  clear: (key: string) => void;
  dispose: () => void;
}

export interface LifecycleHooks {
  beforeRules?: (ctx: Record<string, any>, input: any) => any;
  beforeModel?: (ctx: Record<string, any>, input: any, prompt: string) => any;
  afterTriage?: (ctx: Record<string, any>, input: any, result: TriageResult) => any;
  beforeNotify?: (ctx: Record<string, any>, input: any, result: TriageResult, targets: any[], payload?: any) => any;
  onError?: (ctx: Record<string, any>, input: any, err: unknown) => any;
}

export interface RunTriageOptions {
  dryRun?: boolean;
  settings?: Record<string, any>;
  to?: string;
  date?: string;
  messageId?: string;
  now?: Date;
  tenant?: Partial<TenantContext> | string;
  hooks?: LifecycleHooks | LifecycleHooks[];
  dedupeStore?: DedupeStore;
  conversationBuffer?: ConversationBuffer;
  cooldownTracker?: Pick<ConversationBuffer, "shouldSuppressAlert" | "recordAlert">;
  decisionInvoker?: (env: Env | Record<string, any>, model: string, prompt: string, options?: Record<string, any>) => Promise<any>;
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
    to?: string;
    subject?: string;
    body?: string;
    date?: string;
    summarized?: boolean;
    includeReason?: boolean;
    includeAccountType?: boolean;
    categoryId?: string | null;
    triagePriority?: number;
    groupKey?: string;
    conversationId?: string;
    sourceKind?: string;
  }, options?: { tenant?: TenantContext; targets?: any[] }) => Promise<any>;
}

export interface TriageResult {
  is_urgent: boolean;
  account_type: "PERSONAL" | "WORK" | "AUTOMATED" | "OTHER";
  reason: string;
  summary: string;
  priority: number;
  category_id: string | null;
  confidence: number | null;
  _meta: {
    model: string;
    provider: string;
    source: "ai" | "rule" | "hook" | "dedupe" | "decision";
    matchedRule: { rule: string; pattern: string } | null;
    suppressedByQuietHours: boolean;
    suppressedByCooldown: boolean;
    deduplicated: boolean;
    quietHoursOverride: boolean;
    categoryId: string | null;
    priority: number;
    dispatched: boolean;
    summarized: boolean;
    fallbackAttempts: number;
    durationMs: number;
    tenant: TenantContext;
    cascade?: {
      stage: "decision" | "llm";
      escalated: boolean;
      decisionScore: number | null;
      decisionLabel: string | null;
      escalationReason?: string | null;
    };
    dispatch?: any;
  };
}

export interface SecretVault {
  setSecret: (scope: any, value: any) => Promise<void>;
  getSecret: (scope: any) => Promise<any>;
  deleteSecret: (scope: any) => Promise<void>;
  hasSecret: (scope: any) => Promise<boolean>;
  rotateMasterKey?: (scopes: any, newMasterKey: string) => Promise<boolean>;
}

export interface MessageSource {
  id: string;
  kind: "email" | "chat" | "event" | "notification";
  readOnly?: boolean;
  start?: (handler: (envelope: MessageEnvelope, meta?: Record<string, any>) => any) => Promise<any>;
  stop?: () => Promise<void>;
}

export interface DecisionModelOutput {
  label: string;
  score: number;
  scoresByCategory?: Record<string, number>;
}

export interface OrgPolicy {
  orgDefaults?: Record<string, any>;
  orgLockedPolicies?: Record<string, any>;
}

export interface AuthProvider {
  id: string;
  authenticate: (request: Request, env: Env | Record<string, any>, options?: Record<string, any>) => Promise<{
    authenticated: boolean;
    status: number;
    error?: string;
    tenant?: Partial<TenantContext> | string;
    principal?: { id: string; roles: string[] };
    token?: string;
    isCapabilityToken?: boolean;
  }>;
}

export interface ConfigModule {
  getExistingToken: (env: Env | Record<string, any>, key: string) => Promise<string | null>;
  isSetupPending: (env: Env | Record<string, any>) => Promise<boolean>;
  setInitialToken: (env: Env | Record<string, any>, key: string, value?: string) => Promise<string>;
  getOrInitToken: (env: Env | Record<string, any>, key: string) => Promise<string | null>;
  rotateToken: (env: Env | Record<string, any>, key: string) => Promise<string>;
  getConfiguredModels: (env: Env | Record<string, any>, settings?: Record<string, any> | null) => string[];
  parseModelList: (value: unknown) => string[];
  getTriageSchema: (summarize?: boolean, options?: { categorized?: boolean }) => Record<string, any>;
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
    sender?: string;
    to?: string;
    subject?: string;
    body?: string;
    reason?: string;
    accountType?: string;
    summarized?: boolean;
    includeReason?: boolean;
    includeAccountType?: boolean;
  }) => Promise<any>;
}
