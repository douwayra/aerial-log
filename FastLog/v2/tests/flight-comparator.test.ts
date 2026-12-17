import { describe, expect, it } from "vitest"
import {
  compareFlights,
  serializeFlightComparisonCsv,
  serializeFlightComparisonJson,
  type ComparisonFlightInput,
  type ExecutableMetricDefinition,
  type SectionDefinition
} from "../src/index.js"

const sections: SectionDefinition[] = [
  { id: "vol", label: "Vol", order: 1, type: "markers", amPrefix: "VOL" },
  { id: "vibrations", label: "Vibrations", order: 2, type: "markers", amPrefix: "VIBE" }
]

const metrics: Record<string, ExecutableMetricDefinition> = {
  vbat_min: {
    id: "vbat_min",
    label: "Tension batterie min",
    amKey: "BAT_MIN",
    unit: "V",
    decimals: 2,
    sections: ["vol"],
    kind: "simple",
    source: { message: "BAT", instance: 0, field: "Volt" },
    stat: { kind: "min" }
  },
  vibe_max: {
    id: "vibe_max",
    label: "Vibration max Z",
    amKey: "VIBE_Z",
    unit: "m/s²",
    decimals: 1,
    sections: ["vibrations"],
    kind: "simple",
    source: { message: "VIBE", instance: 0, field: "VibeZ" },
    stat: { kind: "max" }
  },
  curr_avg: {
    id: "curr_avg",
    label: "Courant moyen",
    amKey: "CURR_AVG",
    unit: "A",
    decimals: 1,
    sections: ["vol"],
    kind: "simple",
    source: { message: "BAT", instance: 0, field: "Curr" },
    stat: { kind: "avg" }
  }
}

function makeFlight(overrides: Partial<ComparisonFlightInput> = {}): ComparisonFlightInput {
  return {
    fileName: "flight.bin",
    profileId: "vtol_quad_can",
    profileName: "Quad VTOL CAN",
    profileVersion: 3,
    flightDurationSeconds: 600,
    flightMode: "transition",
    metrics: [
      { section: "vol", metric: "vbat_min", value: 44.0, nSamples: 100, status: "WARN" },
      { section: "vol", metric: "curr_avg", value: 25.0, nSamples: 100, status: "OK" },
      { section: "vibrations", metric: "vibe_max", value: 14.0, nSamples: 100, status: "OK" }
    ],
    parameters: {
      Q_A_RAT_P: 0.25,
      STAT_RUNTIME: 1200,
      BATT_CAPACITY: 16000
    },
    ...overrides
  }
}

describe("compareFlights", () => {
  it("computes deltas, regressions, improvements, and parameter diffs cleanly", () => {
    const flightA = makeFlight({ fileName: "vol_A.bin" })
    const flightB = makeFlight({
      fileName: "vol_B.bin",
      flightDurationSeconds: 720,
      metrics: [
        { section: "vol", metric: "vbat_min", value: 46.2, nSamples: 120, status: "OK" },
        { section: "vol", metric: "curr_avg", value: 25.0, nSamples: 120, status: "OK" },
        { section: "vibrations", metric: "vibe_max", value: 32.5, nSamples: 120, status: "ALERT" }
      ],
      parameters: {
        Q_A_RAT_P: 0.31,
        STAT_RUNTIME: 1920,
        BATT_CAPACITY: 16000,
        WPNAV_SPEED: 1500
      }
    })

    const result = compareFlights(flightA, flightB, {
      sections,
      metrics,
      exclusions: [{ id: "stats", patterns: ["STAT_*"], reason: "compteurs runtime" }]
    })

    expect(result.summary.durationDelta).toBe(120)
    expect(result.summary.alertA).toBe(0)
    expect(result.summary.alertB).toBe(1)
    expect(result.summary.alertDelta).toBe(1)
    expect(result.summary.regressions).toBe(1)
    expect(result.summary.improvements).toBe(1)
    expect(result.summary.metricsSame).toBe(1)
    expect(result.summary.paramsChanged).toBe(1)
    expect(result.summary.paramsAddedInB).toBe(1)
    expect(result.summary.paramsRemovedInB).toBe(0)
    expect(result.summary.paramsExcludedChanged).toBe(1)

    const vbatRow = result.metrics.find((m) => m.metric === "vbat_min")!
    expect(vbatRow.trend).toBe("IMPROVED")
    expect(vbatRow.delta).toBeCloseTo(2.2, 5)
    expect(vbatRow.deltaPercent).toBeCloseTo(5.0, 4)

    const vibeRow = result.metrics.find((m) => m.metric === "vibe_max")!
    expect(vibeRow.trend).toBe("REGRESSION")
    expect(vibeRow.delta).toBeCloseTo(18.5, 5)

    const currRow = result.metrics.find((m) => m.metric === "curr_avg")!
    expect(currRow.trend).toBe("SAME")

    const paramGain = result.parameters.find((p) => p.name === "Q_A_RAT_P")!
    expect(paramGain.status).toBe("CHANGED")
    expect(paramGain.excluded).toBe(false)
    expect(paramGain.delta).toBeCloseTo(0.06, 5)

    const paramStat = result.parameters.find((p) => p.name === "STAT_RUNTIME")!
    expect(paramStat.status).toBe("CHANGED")
    expect(paramStat.excluded).toBe(true)
    expect(paramStat.exclusionReason).toBe("compteurs runtime")

    const paramAdded = result.parameters.find((p) => p.name === "WPNAV_SPEED")!
    expect(paramAdded.status).toBe("ADDED_IN_B")
  })

  it("handles float32 parameter parity and exports valid CSV/JSON", () => {
    const flightA = makeFlight({
      parameters: { INS_GYRO_FILTER: 20.000000001 }
    })
    const flightB = makeFlight({
      parameters: { INS_GYRO_FILTER: 20.0 }
    })

    const result = compareFlights(flightA, flightB, { sections, metrics })
    const filterRow = result.parameters.find((p) => p.name === "INS_GYRO_FILTER")!
    expect(filterRow.status).toBe("SAME")

    const csv = serializeFlightComparisonCsv(result)
    expect(csv).toContain("type,section_or_group,id_or_param")
    expect(csv).toContain("metric,Vol,vbat_min")

    const json = JSON.parse(serializeFlightComparisonJson(result))
    expect(json.flightA.fileName).toBe("flight.bin")
    expect(json.metrics).toHaveLength(3)
  })
})
