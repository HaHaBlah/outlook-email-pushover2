import type { Env, RunTriageOptions, TriageResult } from "../types";

export declare function runTriage(
  sender: string,
  subject: string,
  body: string,
  env: Env,
  options?: RunTriageOptions
): Promise<TriageResult>;
