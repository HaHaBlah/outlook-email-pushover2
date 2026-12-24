import type { Env, MessageEnvelope, EnvelopeBatch, RunTriageOptions, TriageResult } from "../types";

export declare function triageEnvelope(
  envelopeOrBatch: MessageEnvelope | EnvelopeBatch | Record<string, any>,
  env: Env | Record<string, any>,
  options?: RunTriageOptions
): Promise<TriageResult>;

export declare function runTriage(
  sender: string,
  subject: string,
  body: string,
  env: Env,
  options?: RunTriageOptions
): Promise<TriageResult>;
