import { describe, expect, it } from "vitest"
import { ConfigValidationError, validateCriteria } from "../src/config/validate-criteria.js"
import type { Criterion, MetricCatalog } from "../src/types.js"

const catalog: MetricCatalog = {
  bat_cruise_curr_max: {
    id: "bat_cruise_curr_max",
    label: "Courant max",
    sections: ["tr", "ab"]
  }
}
const sections = new Set(["tr", "ab"])
const validCriterion: Criterion = {
  section: "tr",
  metric: "bat_cruise_curr_max",
  min: 65,
  max: 85,
  enabled: true,
  severity: "ALERT"
}

describe("validateCriteria", () => {
  it("accepts multiple section-specific criteria for one metric", () => {
    const criteria = [
      validCriterion,
      { ...validCriterion, section: "ab", min: null, max: 45 }
    ]
    expect(() => validateCriteria(criteria, catalog, sections, "profiles/quad.json")).not.toThrow()
  })

  it("rejects invalid bounds with a file and JSON path", () => {
    expect(() =>
      validateCriteria(
        [{ ...validCriterion, min: 85, max: 65 }],
        catalog,
        sections,
        "profiles/quad.json"
      )
    ).toThrow("profiles/quad.json/criteria/0: min must be less than max")
  })

  it("rejects duplicate section/metric criteria", () => {
    expect(() =>
      validateCriteria(
        [validCriterion, validCriterion],
        catalog,
        sections,
        "profiles/quad.json"
      )
    ).toThrow(/duplicate criterion/)
  })

  it("rejects unknown metrics and disallowed metric sections", () => {
    expect(() =>
      validateCriteria(
        [{ ...validCriterion, metric: "unknown_metric" }],
        catalog,
        sections,
        "profiles/quad.json"
      )
    ).toThrow(/unknown metric/)
    expect(() =>
      validateCriteria(
        [{ ...validCriterion, section: "cr" }],
        catalog,
        sections,
        "profiles/quad.json"
      )
    ).toThrow(/unknown section/)
    expect(() =>
      validateCriteria(
        [{ ...validCriterion, section: "cr" }],
        catalog,
        new Set(["tr", "ab", "cr"]),
        "profiles/quad.json"
      )
    ).toThrow(/not allowed in section/)
  })

  it("does not accept inherited object properties as catalog metrics", () => {
    expect(() =>
      validateCriteria(
        [{ ...validCriterion, metric: "toString" }],
        catalog,
        sections,
        "profiles/quad.json"
      )
    ).toThrow(/unknown metric/)
  })

  it("rejects malformed entries with the config path", () => {
    try {
      validateCriteria(
        [{ ...validCriterion, severity: "INFO" }],
        catalog,
        sections,
        "profiles/quad.json"
      )
      throw new Error("expected validation to fail")
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigValidationError)
      expect((error as Error).message).toContain("profiles/quad.json/criteria/0")
    }
  })
})
