export const SEVERITIES = ["critical", "high", "medium", "low", "info"] as const;
export type Severity = (typeof SEVERITIES)[number];

export const SEVERITY_RANK: Record<Severity, number> = {
  critical: 4,
  high: 3,
  medium: 2,
  low: 1,
  info: 0,
};

export type RuleId =
  | "MISSING_PLAYER_PARAM"
  | "MISSING_TYPE_CHECK"
  | "TRUSTED_CLIENT_VALUE"
  | "CLIENT_INSTANCE_TRUST"
  | "MISSING_NUMERIC_VALIDATION"
  | "NO_RATE_LIMIT"
  | "NO_STATE_CHECK"
  | "MISSING_AFFORDABILITY_CHECK"
  | "UNBOUNDED_STRING"
  | "UNBOUNDED_TABLE"
  | "CODE_EXECUTION";

export interface Finding {
  rule: RuleId | string;
  severity: Severity;
  title: string;
  detail: string;
  remote?: string;
  param?: string;
  line?: number;
  evidence?: string;
  fix?: string;
  source?: "static" | "dynamic";
  attack?: {
    id: string;
    description: string;
    client_luau?: string;
  };
}

export function sortFindings<T extends { severity: Severity }>(f: T[]): T[] {
  return [...f].sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity]);
}
