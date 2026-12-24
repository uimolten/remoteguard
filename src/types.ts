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
  | "CODE_EXECUTION"
  | "CLIENT_DATASTORE_WRITE"
  | "RECEIPT_NO_PRODUCT_CHECK"
  | "RECEIPT_PLAYER_NOT_VERIFIED"
  | "RECEIPT_GRANTED_BEFORE_SAVE"
  | "RECEIPT_NO_PURCHASE_ID_CHECK"
  | "MISSING_DISTANCE_CHECK"
  | "INTERACTION_NO_DISTANCE_CHECK"
  | "BACKDOOR_REQUIRE_ASSET_ID"
  | "BACKDOOR_LOADSTRING"
  | "BACKDOOR_FENV"
  | "BACKDOOR_INSERT_ASSET"
  | "BACKDOOR_OBFUSCATED"
  | "BACKDOOR_HIDDEN_SCRIPT"
  | "EXPOSED_WEBHOOK"
  | "EXPOSED_SECRET"
  | "EXPOSED_ADMIN_LIST"
  | "SERVER_LOGIC_CLIENT_VISIBLE"
  | "DS_NO_PCALL"
  | "DS_SETASYNC_PLAYER_DATA"
  | "DS_NO_BINDTOCLOSE"
  | "DS_NO_SESSION_LOCK"
  | "TEXT_NOT_FILTERED"
  | "CLIENT_SETS_POSITION"
  | "CLIENT_TO_HTTP"
  | "CLIENT_SIDE_GATE"
  | "CLIENT_SIDE_ANTICHEAT"
  | "CLIENT_ONLY_CHANGE"
  | "CLIENT_CHOSEN_MEMBER"
  | "CHECK_THEN_WAIT"
  | "PURCHASE_SIGNAL_TRUSTED"
  | "PASS_TRIAL_SAVED"
  | "INVOKE_CLIENT"
  | "TELEPORT_DATA_TRUSTED"
  | "SERVER_WALKSPEED_CHECK"
  | "ADMIN_BY_NAME"
  | "SHARED_DEFAULT_TABLE"
  | "TOOL_TOUCH_DAMAGE"
  | "DS_LOAD_FAIL_SAVES_DEFAULTS"
  | "DS_UPDATE_IGNORES_OLD";

export interface Finding {
  rule: RuleId | string;
  severity: Severity;
  title: string;
  detail: string;
  remote?: string;
  /** Source file, set by the folder scanner. */
  file?: string;
  param?: string;
  line?: number;
  evidence?: string;
  fix?: string;
  /** Plain-language consequence, for people who are not security experts. */
  impact?: string;
  source?: "static" | "dynamic";
  attack?: {
    id: string;
    description: string;
    client_luau?: string;
    /** True when the attack was generated for a static finding and has not been run yet. */
    untested?: boolean;
  };
}

export function sortFindings<T extends { severity: Severity }>(f: T[]): T[] {
  return [...f].sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity]);
}
