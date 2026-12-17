import { describe, expect, it } from "vitest"
import {
  calculateStatistic,
  runMetricEngine
} from "../src/metrics/metric-engine.js"
import { evaluateFormula } from "../src/metrics/formula.js"
import type {
  Criterion,
  ExecutableMetricDefinition,
  MetricDataSource,
  ProfileRoles,
  SectionWindow,
  TimeSample
} from "../src/types.js"

const section: SectionWindow = {
  section: "tr",
  start: 0,
  end: 10,
  status: "ACTIVE",
  missingMarkers: []
}

const dataByKey: Record<string, TimeSample[]> = {
  "RCOU:null:C5": [
    { time: 2, value: 10 },
    { time: 9, value: 20 },
    { time: 11, value: 100 }
  ],
  "RCOU:null:C6": [
    { time: 1, value: 12 },
    { time: 4, value: 30 }
  ],
  "BAT:1:Curr": [
    { time: 3, value: 12 },
    { time: 12, value: 50 }
  ]
}

const data: MetricDataSource = {
  readSeries(message, instance, field) {
    return dataByKey[`${message}:${instance}:${field}`]
  }
}

const roles: ProfileRoles = {
  vtol_front: { kind: "channels", message: "RCOU", instance: null, channels: ["C5", "C6"] },
  bat_vtol: { kind: "instance", message: "BAT", instance: 1 }
}

const metrics: Record<string, ExecutableMetricDefinition> = {
  motor_front_avg: {
    id: "motor_front_avg",
    label: "Moyenne moteur avant",
    kind: "group",
    source: { role: "vtol_front", field: "Output" },
    stat: { kind: "avg" },
    groupAgg: "avg",
    sections: ["tr"]
  },
  motor_front_spread: {
    id: "motor_front_spread",
    label: "Écart moteurs avant",
    kind: "group",
    source: { role: "vtol_front", field: "Output" },
    stat: { kind: "avg" },
    groupAgg: "spread",
    sections: ["tr"]
  },
  battery_current_max: {
    id: "battery_current_max",
    label: "Courant batterie VTOL max",
    kind: "simple",
    source: { role: "bat_vtol", field: "Curr" },
    stat: { kind: "max" },
    sections: ["tr"]
  },
  motor_formula: {
    id: "motor_formula",
    label: "Formule de moteur",
    kind: "formula",
    expr: "(motor_front_avg - motor_front_spread) / 2",
    sections: ["tr"]
  },
  absent_role_metric: {
    id: "absent_role_metric",
    label: "Métrique sans rôle",
    kind: "simple",
    source: { role: "esc_vtol", field: "Temp" },
    stat: { kind: "max" },
    sections: ["tr"]
  }
}

function criterion(metric: string, max: number | null = null): Criterion {
  return {
    section: "tr",
    metric,
    min: null,
    max,
    enabled: true,
    severity: "ALERT"
  }
}

describe("calculateStatistic", () => {
  it("calculates statistics using only samples inside the section window", () => {
    const samples = dataByKey["RCOU:null:C5"]!
    expect(calculateStatistic(samples, { kind: "avg" }, section)).toMatchObject({
      value: 15,
      nSamples: 2
    })
    expect(calculateStatistic(samples, { kind: "devmax", reference: 15 }, section).value).toBe(-5)
    expect(calculateStatistic(samples, { kind: "percentile", percentile: 50 }, section).value).toBe(10)
    expect(calculateStatistic(samples, { kind: "window_avg", edge: "start", seconds: 3 }, section).value).toBe(10)
    expect(calculateStatistic(samples, { kind: "count", operator: ">=", value: 20 }, section).value).toBe(1)
  })

  it("returns null for an empty sample window", () => {
    expect(calculateStatistic([], { kind: "max" }, section)).toMatchObject({
      value: null,
      nSamples: 0
    })
  })
})

describe("evaluateFormula", () => {
  it("evaluates arithmetic with metric dependencies without dynamic code execution", () => {
    const result = evaluateFormula("(left - right) / 2 + 3", (id) => ({
      value: id === "left" ? 20 : 6,
      nSamples: 4,
      roleAvailable: true
    }))
    expect(result).toEqual({ value: 10, nSamples: 4, roleAvailable: true })
  })

  it("reports missing dependencies and rejects division by zero", () => {
    expect(evaluateFormula("left + 1", () => ({
      value: null,
      nSamples: 0,
      roleAvailable: false
    }))).toEqual({ value: null, nSamples: 0, roleAvailable: false })
    expect(() => evaluateFormula("left / 0", () => ({
      value: 3,
      nSamples: 1,
      roleAvailable: true
    }))).toThrow(/divides by zero/)
    expect(() => evaluateFormula("1 + 2", () => ({
      value: 0,
      nSamples: 0,
      roleAvailable: true
    }))).toThrow(/must reference at least one metric/)
  })
})

describe("runMetricEngine", () => {
  it("evaluates simple, group, and formula metrics per profile role and section", () => {
    const results = runMetricEngine({
      metrics,
      criteria: [
        criterion("motor_front_avg"),
        criterion("motor_front_spread", 5),
        criterion("battery_current_max", 15),
        criterion("motor_formula"),
        criterion("absent_role_metric")
      ],
      sections: [section],
      roles,
      data
    })
    expect(results.map(({ value, status }) => [value, status])).toEqual([
      [18, "OK"],
      [6, "ALERT"],
      [12, "OK"],
      [6, "OK"],
      [null, "NA"]
    ])
    expect(results[4]?.reason).toBe("role-unavailable")
  })

  it("applies metric scales before evaluation and before formula dependencies", () => {
    const scaledMetrics: Record<string, ExecutableMetricDefinition> = {
      scaled_battery_current: {
        ...metrics.battery_current_max!,
        id: "scaled_battery_current",
        scale: 0.1
      },
      scaled_formula: {
        id: "scaled_formula",
        label: "Scaled formula",
        kind: "formula",
        expr: "scaled_battery_current * 2",
        sections: ["tr"]
      }
    }
    const results = runMetricEngine({
      metrics: scaledMetrics,
      criteria: [
        criterion("scaled_battery_current", 1.3),
        criterion("scaled_formula", 2.5)
      ],
      sections: [section],
      roles,
      data
    })
    expect(results[0]?.value).toBeCloseTo(1.2)
    expect(results[0]?.status).toBe("OK")
    expect(results[1]?.value).toBeCloseTo(2.4)
    expect(results[1]?.status).toBe("OK")
  })

  it("returns NA for metrics in a missing phase and ERROR for cyclic formulas", () => {
    const missingSection: SectionWindow = {
      ...section,
      status: "MISSING_PHASE",
      start: null,
      end: null,
      missingMarkers: ["transition_start"]
    }
    const missingResult = runMetricEngine({
      metrics,
      criteria: [criterion("battery_current_max")],
      sections: [missingSection],
      roles,
      data
    })
    expect(missingResult[0]?.status).toBe("NA")
    expect(missingResult[0]?.reason).toBe("phase-missing")

    const circularMetrics = {
      ...metrics,
      first: {
        id: "first",
        label: "First",
        kind: "formula",
        expr: "second + 1",
        sections: ["tr"]
      },
      second: {
        id: "second",
        label: "Second",
        kind: "formula",
        expr: "first + 1",
        sections: ["tr"]
      }
    } as Record<string, ExecutableMetricDefinition>
    const cyclicResult = runMetricEngine({
      metrics: circularMetrics,
      criteria: [criterion("first")],
      sections: [section],
      roles,
      data
    })
    expect(cyclicResult[0]?.status).toBe("ERROR")
    expect(cyclicResult[0]?.reason).toMatch(/Circular metric formula/)
  })

  it("returns an explicit ERROR when a computed function is missing", () => {
    const computedMetric: Record<string, ExecutableMetricDefinition> = {
      transition_time: {
        id: "transition_time",
        label: "Temps de transition",
        kind: "computed",
        fn: "transition_time",
        sections: ["tr"]
      }
    }
    const results = runMetricEngine({
      metrics: computedMetric,
      criteria: [criterion("transition_time")],
      sections: [section],
      roles,
      data
    })
    expect(results[0]?.status).toBe("ERROR")
    expect(results[0]?.reason).toContain('not registered')
  })
})
