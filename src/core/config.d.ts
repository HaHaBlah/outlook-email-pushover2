import type { Env, ConfigModule } from "../types";

export declare const DEFAULT_MODELS: string[];
export declare const VALID_ACCOUNT_TYPES: Set<string>;
export declare const TRIAGE_SCHEMA: {
  type: "object";
  properties: {
    is_urgent: { type: "boolean"; description: string };
    account_type: { type: "string"; enum: string[]; description: string };
    reason: { type: "string"; description: string };
    summary: { type: "string"; description: string };
  };
  required: string[];
  additionalProperties: boolean;
};

export declare const TRIAGE_SCHEMA_NO_SUMMARY: {
  type: "object";
  properties: {
    is_urgent: { type: "boolean"; description: string };
    account_type: { type: "string"; enum: string[]; description: string };
    reason: { type: "string"; description: string };
  };
  required: string[];
  additionalProperties: boolean;
};

export declare const TRIAGE_SCHEMA_CATEGORIZED: Record<string, any>;
export declare const TRIAGE_SCHEMA_CATEGORIZED_NO_SUMMARY: Record<string, any>;

export declare const getExistingToken: ConfigModule["getExistingToken"];
export declare const isSetupPending: ConfigModule["isSetupPending"];
export declare const setInitialToken: ConfigModule["setInitialToken"];
export declare const getOrInitToken: ConfigModule["getOrInitToken"];
export declare const rotateToken: ConfigModule["rotateToken"];
export declare const getConfiguredModels: ConfigModule["getConfiguredModels"];
export declare const parseModelList: ConfigModule["parseModelList"];
export declare const getTriageSchema: ConfigModule["getTriageSchema"];
export type _ConfigEnv = Env;
