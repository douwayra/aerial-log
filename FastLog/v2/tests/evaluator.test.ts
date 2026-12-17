import { describe, expect, it } from "vitest"
import { evaluateMetric } from "../src/evaluator.js"
import type { Criterion, MetricEvaluationContext, MetricValue } from "../src/types.js"

const criterion: Criterion = {
  section: "tr",
  metric: "bat_cruise_curr_max",
  min: 65,
  max: 85,
  enabled: true,
  severity: "ALERT"
}

const activeContext: MetricEvaluationContext = {
  sectionStatus: "ACTIVE",
  roleAvailable: true
}

function value(overrides: Partial<MetricValue> = {}): MetricValue {
  return {
    section: "tr",
    metric: "bat_cruise_curr_max",
    value: 75,
    nSamples: 10,
    ...overrides
  }
}

describe("evaluateMetric", () => {
  it("returns OK for values strictly inside configured bounds", () => {
    expect(evaluateMetric(value(), criterion, activeContext).status).toBe("OK")
  })

  it("applies strict boundaries by default and supports inclusive boundaries", () => {
    expect(evaluateMetric(value({ value: 65 }), criterion, activeContext).status).toBe("ALERT")
    expect(
      evaluateMetric(value({ value: 65 }), criterion, {
        ...activeContext,
        boundary: "inclusive"
      }).status
    ).toBe("OK")
  })

  it("returns the configured severity when the value is outside the bounds", () => {
    const warnCriterion = { ...criterion, severity: "WARN" as const }
    expect(evaluateMetric(value({ value: 90 }), warnCriterion, activeContext).status).toBe("WARN")
  })

  it.each([
    ["missing phase", { ...activeContext, sectionStatus: "MISSING_PHASE" as const }, "NA", "phase-missing"],
    ["disabled section", { ...activeContext, sectionStatus: "DISABLED" as const }, "DISABLED", "section-disabled"],
    ["missing role", { ...activeContext, roleAvailable: false }, "NA", "role-unavailable"]
  ])("reports %s without evaluating thresholds", (_name, context, status, reason) => {
    const result = evaluateMetric(value({ value: 100 }), criterion, context)
    expect(result.status).toBe(status)
    expect(result.reason).toBe(reason)
  })

  it("returns NA when no samples or no value are available", () => {
    expect(evaluateMetric(value({ nSamples: 0 }), criterion, activeContext).status).toBe("NA")
    expect(evaluateMetric(value({ value: null }), criterion, activeContext).status).toBe("NA")
  })

  it("reports invalid values and invalid criteria as errors", () => {
    expect(evaluateMetric(value({ value: Number.NaN }), criterion, activeContext).status).toBe("ERROR")
    expect(
      evaluateMetric(value(), { ...criterion, min: 85 }, activeContext).reason
    ).toBe("invalid-criterion-bounds")
    expect(
      evaluateMetric(value(), { ...criterion, metric: "another_metric" }, activeContext).reason
    ).toBe("criterion-target-mismatch")
  })
})
