import { describe, it, expect } from "vitest";
import { rnp } from "./setup.js";
import { SecurityFlags, SecurityLevel } from "../../ts/index.js";

describe("security profile", () => {
  it("enumerates the default rules with normalized types", () => {
    const ffi = rnp().createFfi();
    try {
      const count = ffi.securityRuleCount();
      expect(count).toBeGreaterThan(0);
      const rules = ffi.securityRules();
      expect(rules.length).toBe(count);
      for (const [index, rule] of rules.entries()) {
        expect(ffi.securityRuleAt(index)).toEqual(rule);
        expect(["hash", "symmetric", "asymmetric"]).toContain(rule.type);
        expect(rule.name.length).toBeGreaterThan(0);
      }
      const sha1 = rules.find(
        (rule) =>
          rule.type === "hash" &&
          rule.name === "SHA1" &&
          rule.level === SecurityLevel.INSECURE,
      );
      expect(sha1).toBeDefined();
      expect(() => ffi.securityRuleAt(count)).toThrow();
    } finally {
      ffi.destroy();
    }
  });

  it("reads, adds, and removes rules", () => {
    const ffi = rnp().createFfi();
    try {
      const initial = ffi.getSecurityRule("hash", "SHA256");
      expect(initial.level).toBe(SecurityLevel.DEFAULT);

      ffi.addSecurityRule("hash", "SHA256", SecurityLevel.INSECURE, {
        from: 1_700_000_000,
      });
      const added = ffi.getSecurityRule("hash", "SHA256", {
        time: 1_700_000_000,
      });
      expect(added.level).toBe(SecurityLevel.INSECURE);
      expect(added.from).toBe(1_700_000_000);

      const removed = ffi.removeSecurityRule("hash", "SHA256", {
        level: SecurityLevel.INSECURE,
        from: 1_700_000_000,
      });
      expect(removed).toBe(1);

      const restored = ffi.getSecurityRule("hash", "SHA256", {
        time: 1_700_000_000,
      });
      expect(restored.level).toBe(SecurityLevel.DEFAULT);
    } finally {
      ffi.destroy();
    }
  });

  it("reports FIPS mode and exposes security flag constants", () => {
    const ffi = rnp().createFfi();
    try {
      expect(typeof ffi.isFipsModeEnabled()).toBe("boolean");
      expect(SecurityFlags.OVERRIDE).toBe(1 << 0);
      expect(SecurityFlags.SIGN_KEY).toBe(1 << 3);
      expect(SecurityFlags.SIGN_DATA).toBe(1 << 4);
      expect(SecurityFlags.ENCRYPT).toBe(1 << 5);
      expect(SecurityFlags.DECRYPT).toBe(1 << 6);
      expect(SecurityFlags.GENERATE_KEY).toBe(1 << 7);
      expect(SecurityFlags.REMOVE_ALL).toBe(1 << 16);
    } finally {
      ffi.destroy();
    }
  });
});
