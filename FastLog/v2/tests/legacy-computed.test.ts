import { describe, expect, it } from "vitest"
import { legacyComputedMetrics } from "../src/metrics/legacy-computed.js"
import { runMetricEngine } from "../src/metrics/metric-engine.js"
import type {
  ExecutableMetricDefinition,
  MetricDataSource,
  ParameterComparison,
  SectionWindow,
  TimeSample
} from "../src/types.js"

const section: SectionWindow = {
  section: "pr_away",
  start: 0,
  end: 10,
  status: "ACTIVE",
  missingMarkers: []
}

function evaluate(
  metric: ExecutableMetricDefinition,
  dataByKey: Record<string, TimeSample[]>,
  options: {
    section?: SectionWindow
    markers?: Record<string, { id: string; time: number | null; times: number[]; messageIndex: number | null }>
    parameterResults?: ParameterComparison[]
  } = {}
) {
  const sectionWindow = options.section ?? section
  const data: MetricDataSource = {
    readSeries(message, instance, field) {
      return dataByKey[`${message}:${instance}:${field}`]
    }
  }
  return runMetricEngine({
    metrics: { [metric.id]: metric },
    criteria: [{
      section: sectionWindow.section,
      metric: metric.id,
      min: null,
      max: null,
      enabled: true,
      severity: "ALERT"
    }],
    sections: [sectionWindow],
    roles: {},
    data,
    computed: legacyComputedMetrics,
    ...(options.markers === undefined ? {} : { markers: options.markers }),
    ...(options.parameterResults === undefined
      ? {}
      : { parameterResults: options.parameterResults })
  })[0]!
}

describe("legacy computed metric functions", () => {
  it("uses the longest level-flight plateau and low-pass filter (alpha=0.05) for track_delta max_d", () => {
    const result = evaluate({
      id: "att_des_h_max_d",
      label: "Altitude tracking maximum delta",
      amKey: "att_Des-h_max_d",
      kind: "computed",
      fn: "track_delta",
      sections: ["pr_away"]
    }, {
      "TECS:null:dhdem": [
        { time: 1, value: 1 },
        { time: 2, value: 0 },
        { time: 3, value: 0 },
        { time: 4, value: 0.2 },
        { time: 5, value: 0 }
      ],
      "TECS:null:h": [
        { time: 2, value: 100 },
        { time: 3, value: 101 }
      ],
      "TECS:null:hdem": [
        { time: 2, value: 102 },
        { time: 3, value: 105 }
      ]
    })
    // sample 1: |2| -> 0.05*2 = 0.1; sample 2: |4| -> 0.95*0.1 + 0.05*4 = 0.295
    expect(result.status).toBe("OK")
    expect(result.nSamples).toBe(2)
    expect(result.value).toBeCloseTo(0.295, 6)
  })

  it("computes para_altdelta_max without low-pass filtering when state == 1", () => {
    const result = evaluate({
      id: "para_altdelta_max",
      label: "Parachute altitude delta",
      amKey: "para_altdelta_max",
      kind: "computed",
      fn: "para",
      sections: ["ch"]
    }, {
      "PARA:null:state": [{ time: 2, value: 0 }, { time: 3, value: 1 }],
      "PARA:null:alt": [{ time: 2, value: 10 }, { time: 3, value: 100 }],
      "PARA:null:t_alt": [{ time: 2, value: 50 }, { time: 3, value: 106 }]
    }, {
      section: { ...section, section: "ch" }
    })
    expect(result).toMatchObject({ value: 6, nSamples: 1, status: "OK" })
  })

  it("counts lane_switch marker occurrences inside the active section", () => {
    const result = evaluate({
      id: "lane_switch_count",
      label: "EKF lane switches",
      kind: "computed",
      fn: "lane_switch",
      sections: ["ff"]
    }, {}, {
      section: { ...section, section: "ff", start: 0, end: 50 },
      markers: {
        lane_switch: { id: "lane_switch", time: 10, times: [10, 30, 80], messageIndex: 2 }
      }
    })
    expect(result).toMatchObject({ value: 2, nSamples: 1, status: "OK" })
  })

  it("reports transition time from the corresponding phase markers", () => {
    const result = evaluate({
      id: "transition_time",
      label: "Transition time",
      kind: "computed",
      fn: "transition_time",
      sections: ["tr"]
    }, {}, {
      section: { ...section, section: "tr" },
      markers: {
        transition_start: { id: "transition_start", time: 12, times: [12], messageIndex: 2 },
        transition_end: { id: "transition_end", time: 27, times: [27], messageIndex: 4 }
      }
    })
    expect(result).toMatchObject({ value: 15, nSamples: 1, status: "OK" })
  })

  it("counts missing and mismatched parameters but excludes ignored values", () => {
    const result = evaluate({
      id: "warnings",
      label: "Parameter warnings",
      amKey: "Warnings",
      kind: "computed",
      fn: "pm_warnings",
      sections: ["pm"]
    }, {}, {
      section: { ...section, section: "pm", start: null, end: null },
      parameterResults: [
        { name: "A", expected: { mode: "exact", value: 1 }, actual: 2, status: "MISMATCH" },
        { name: "B", expected: { mode: "exact", value: 1 }, actual: null, status: "MISSING" },
        { name: "C", expected: { mode: "ignore" }, actual: null, status: "IGNORED" }
      ]
    })
    expect(result).toMatchObject({ value: 2, nSamples: 1, status: "OK" })
  })

  it("does not compute combined consumption when a battery reports zero usage despite current draw", () => {
    const result = evaluate({
      id: "combined_consumption",
      label: "Combined battery consumption",
      amKey: "batt0+1_consperkm",
      kind: "computed",
      fn: "consperkm",
      sections: ["ff"]
    }, {
      "BAT:0:CurrTot": [{ time: 10, value: 0 }, { time: 20, value: 0 }],
      "BAT:0:Curr": [{ time: 10, value: 10 }, { time: 20, value: 10 }],
      "BAT:1:CurrTot": [{ time: 10, value: 100 }, { time: 20, value: 110 }],
      "BAT:1:Curr": [{ time: 10, value: 10 }, { time: 20, value: 10 }],
      "GPS:0:Spd": [{ time: 10, value: 20 }, { time: 20, value: 20 }]
    }, {
      section: { ...section, section: "ff", start: 10, end: 20 },
    })
    expect(result).toMatchObject({ value: null, nSamples: 0, status: "NA" })
  })
})
