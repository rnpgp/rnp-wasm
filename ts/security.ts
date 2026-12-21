/**
 * ts/security.ts
 * Security profile types and constants.
 *
 * Rule type names use the same feature-type slugs as `Rnp.supportsFeature`:
 * "hash", "symmetric", and "asymmetric".
 */

export const SecurityLevel = {
  PROHIBITED: 0,
  INSECURE: 1,
  DEFAULT: 2,
} as const;

export const SecurityFlags = {
  OVERRIDE: 1 << 0,
  VERIFY_KEY: 1 << 1,
  VERIFY_DATA: 1 << 2,
  SIGN_KEY: 1 << 3,
  SIGN_DATA: 1 << 4,
  ENCRYPT: 1 << 5,
  DECRYPT: 1 << 6,
  GENERATE_KEY: 1 << 7,
  REMOVE_ALL: 1 << 16,
} as const;

export type SecurityUsage =
  | "verify_key"
  | "verify_data"
  | "sign_key"
  | "sign_data"
  | "encrypt"
  | "decrypt"
  | "generate_key";

export const SecurityUsageFlags: Record<SecurityUsage, number> = {
  verify_key: SecurityFlags.VERIFY_KEY,
  verify_data: SecurityFlags.VERIFY_DATA,
  sign_key: SecurityFlags.SIGN_KEY,
  sign_data: SecurityFlags.SIGN_DATA,
  encrypt: SecurityFlags.ENCRYPT,
  decrypt: SecurityFlags.DECRYPT,
  generate_key: SecurityFlags.GENERATE_KEY,
};

export interface SecurityRule {
  /** Feature-type slug: "hash", "symmetric", or "asymmetric". */
  type: string;
  name: string;
  level: number;
  /** Unix timestamp from which the rule applies. */
  from: number;
  flags: number;
}

export interface SecurityRuleState {
  flags: number;
  from: number;
  level: number;
}

export interface SecurityRuleQueryOptions {
  /** Timestamp for which the rule applies (Date or Unix seconds). */
  time?: Date | number | bigint;
  /** Usage to query (single action). */
  usage?: SecurityUsage;
}

export interface SecurityRuleOptions {
  /** Timestamp from which the rule applies (Date or Unix seconds). */
  from?: Date | number | bigint;
  /** Limit the rule to one usage; omitted applies to all usages. */
  usage?: SecurityUsage;
  /** Override all other rules for the feature. */
  override?: boolean;
  /** Additional raw flags OR'ed into the rule flags. */
  flags?: number;
}

export interface SecurityRuleRemoveOptions {
  level?: number;
  from?: Date | number | bigint;
  usage?: SecurityUsage;
  override?: boolean;
  /** Remove all rules for the type and name. */
  all?: boolean;
  /** Additional raw flags OR'ed into the removal flags. */
  flags?: number;
}

/** Convert a JS timestamp to Unix seconds for the FFI. */
export function toUnixSeconds(t: Date | number | bigint | undefined): number {
  if (t === undefined) return 0;
  if (t instanceof Date) return Math.floor(t.getTime() / 1000);
  return Number(t);
}

/** Map a feature-type slug (or RNP_FEATURE_* name) to librnp's rule type string. */
export function featureSlugToRnpType(type: string): string {
  switch (type) {
    case "hash":
    case "hash algorithm":
      return "hash algorithm";
    case "symmetric":
    case "symmetric algorithm":
      return "symmetric algorithm";
    case "asymmetric":
    case "public-key":
    case "public key algorithm":
      return "public key algorithm";
    default:
      return type;
  }
}

/** Map a rule-table type string from librnp to a feature-type slug. */
export function ruleTypeToSlug(type: string): string {
  switch (type) {
    case "public-key":
    case "public key algorithm":
      return "asymmetric";
    case "hash algorithm":
      return "hash";
    case "symmetric algorithm":
      return "symmetric";
    default:
      return type;
  }
}
