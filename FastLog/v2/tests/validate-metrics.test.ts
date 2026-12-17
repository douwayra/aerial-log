import { describe, expect, it } from "vitest"
import { ConfigValidationError } from "../src/config/validate-criteria.js"
import { validateMetricsConfiguration } from "../src/config/validate-metrics.js"
import type { MetricsConfiguration } from "../src/types.js"

const config: MetricsConfiguration = {
  metrics: [
    {
      id: "vtol_front_avg",
      label: "Moyenne avant",
      kind: "group",
      source: { role: "vtol_front", field: "Output" },
      stat: { kind: "avg" },
      groupAgg: "avg",
      sections: ["tr", "ab"]
    },
    {
      id: "vtol_back_avg",
      label: "Moyenne arrière",
      kind: "group",
      source: { role: "vtol_back", field: "Output" },
      stat: { kind: "avg" },
      groupAgg: "avg",
      sections: ["tr"]
    },
    {
      id: "vtol_deseq_avg",
      label: "Déséquilibre moteur",
      kind: "formula",
      expr: "(vtol_back_avg - vtol_front_avg) / 2",
      sections: ["tr"]
    }
  ]
}
const knownSections = new Set(["tr", "ab"])

describe("validateMetricsConfiguration", () => {
  it("accepts reusable metrics and formulas within their allowed sections", () => {
    expect(() =>
      validateMetricsConfiguration(config, knownSections, "config/metrics.json")
    ).not.toThrow()
  })

  it("rejects malformed schemas, duplicate IDs, and unknown sections", () => {
    expect(() =>
      validateMetricsConfiguration(
        { metrics: [{ ...config.metrics[0], stat: { kind: "median" } }] },
        knownSections,
        "config/metrics.json"
      )
    ).toThrow(/config\/metrics.json/)

    expect(() =>
      validateMetricsConfiguration(
        { metrics: [config.metrics[0], config.metrics[0]] },
        knownSections,
        "config/metrics.json"
      )
    ).toThrow(/duplicate metric/)

    expect(() =>
      validateMetricsConfiguration(
        { metrics: [{ ...config.metrics[0], sections: ["unknown"] }] },
        knownSections,
        "config/metrics.json"
      )
    ).toThrow(/unknown section/)
  })

  it("rejects unknown metric references and metrics unavailable in a formula section", () => {
    const unknown: MetricsConfiguration = {
      metrics: [{
        id: "derived",
        label: "Derived",
        kind: "formula",
        expr: "not_in_catalog + 1",
        sections: ["tr"]
      }]
    }
    expect(() =>
      validateMetricsConfiguration(unknown, knownSections, "config/metrics.json")
    ).toThrow(/unknown metric reference/)

    const invalidSection: MetricsConfiguration = {
      metrics: [
        config.metrics[0]!,
        config.metrics[1]!,
        {
          id: "derived",
          label: "Derived",
          kind: "formula",
          expr: "vtol_back_avg + 1",
          sections: ["ab"]
        }
      ]
    }
    expect(() =>
      validateMetricsConfiguration(invalidSection, knownSections, "config/metrics.json")
    ).toThrow(/not available in section/)
  })

  it("rejects circular formulas and malformed expressions", () => {
    const circular: MetricsConfiguration = {
      metrics: [
        { id: "first", label: "First", kind: "formula", expr: "second + 1", sections: ["tr"] },
        { id: "second", label: "Second", kind: "formula", expr: "first + 1", sections: ["tr"] }
      ]
    }
    expect(() =>
      validateMetricsConfiguration(circular, knownSections, "config/metrics.json")
    ).toThrow(/circular formula dependency/)

    const malformed: MetricsConfiguration = {
      metrics: [{
        id: "broken",
        label: "Broken",
        kind: "formula",
        expr: "(1 + 2",
        sections: ["tr"]
      }]
    }
    try {
      validateMetricsConfiguration(malformed, knownSections, "config/metrics.json")
      throw new Error("expected formula validation to fail")
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigValidationError)
      expect((error as Error).message).toContain("/metrics/0/expr")
    }
  })
})
