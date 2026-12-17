import { describe, expect, it } from "vitest"
import legacyThresholds from "../config/legacy-thresholds.json" with { type: "json" }
import metricsConfiguration from "../config/metrics.json" with { type: "json" }
import sectionsConfiguration from "../config/sections.json" with { type: "json" }
import quadProfile from "../profiles/vtol_quad_can.json" with { type: "json" }
import octaProfile from "../profiles/vtol_octa_coax_can.json" with { type: "json" }
import { validateMetricsConfiguration } from "../src/config/validate-metrics.js"
import { validateProfile } from "../src/config/validate-profile.js"
import { validateSectionsConfiguration } from "../src/config/validate-sections.js"
import { legacyComputedMetrics } from "../src/metrics/legacy-computed.js"
import { analyzeDataflashLog } from "../src/worker/dataflash-analysis.js"
import type { DataflashParserLike } from "../src/worker/dataflash-worker-runtime.js"
import type { MetricCatalog } from "../src/types.js"

const knownSections = new Set(sectionsConfiguration.sections.map(({ id }) => id))
const knownMarkers = new Set([
  ...sectionsConfiguration.markers.map(({ id }) => id),
  ...sectionsConfiguration.computedMarkers
])
const metricCatalog: MetricCatalog = Object.fromEntries(
  metricsConfiguration.metrics.map((metric) => [metric.id, metric])
)

describe("migrated v1 Quad profile", () => {
  it("generates and validates all migrated metrics, criteria, and references", () => {
    expect(legacyThresholds.thresholds).toHaveLength(162)
    expect(metricsConfiguration.metrics).toHaveLength(118)
    expect(quadProfile.criteria).toHaveLength(210)
    expect(octaProfile.criteria.length).toBeGreaterThan(quadProfile.criteria.length)

    expect(() => validateMetricsConfiguration(
      metricsConfiguration,
      knownSections,
      "metrics.json"
    )).not.toThrow()
    expect(() => validateProfile(
      quadProfile,
      metricCatalog,
      knownSections,
      knownMarkers,
      "vtol_quad_can.json"
    )).not.toThrow()
    expect(() => validateProfile(
      octaProfile,
      metricCatalog,
      knownSections,
      knownMarkers,
      "vtol_octa_coax_can.json"
    )).not.toThrow()
  })

  it("keeps historical battery and motor-channel source mappings intact", () => {
    const currentTotals = metricsConfiguration.metrics.filter((metric) =>
      metric.amKey === "batt0_currTot" || metric.amKey === "batt1_currTot"
    )
    expect(currentTotals).toHaveLength(2)
    expect(currentTotals.map((metric) => metric.source)).toEqual([
      { role: "bat_cruise", field: "CurrTot" },
      { role: "bat_vtol", field: "CurrTot" }
    ])
    expect(metricsConfiguration.metrics.find((metric) => metric.amKey === "rcou_C5_max"))
      .toMatchObject({
        id: "rcou_m1_max",
        source: { role: "vtol_m1", field: "Output" }
      })
    expect(quadProfile.referenceParams.Q_FRAME_CLASS).toEqual({ mode: "exact", value: 1 })
  })

  it("duplicates shared historical cruise criteria into away and return sections", () => {
    const away = quadProfile.criteria.find((criterion) =>
      criterion.section === "cr_away" && criterion.metric === "bat_cruise_curr_avg"
    )
    const returning = quadProfile.criteria.find((criterion) =>
      criterion.section === "cr_ret" && criterion.metric === "bat_cruise_curr_avg"
    )
    expect(away).toMatchObject({ min: 15, max: 33 })
    expect(returning).toMatchObject({ min: 15, max: 33 })
  })

  it("runs every generated computed metric through the analysis pipeline without errors", () => {
    const markerMessages = [
      [1, "Throttle armed"],
      [2, "1 VTOLTakeoff"],
      [10, "Mission: 2 WP"],
      [22, "Set airspeed"],
      [25, "Transition done"],
      [120, "SetServo"],
      [180, "VTOL airbrake"],
      [190, "VTOL position2 started"],
      [200, "Throttle disarmed"]
    ] as const
    const parser: DataflashParserLike = {
      messageTypes: { MSG: {}, PARM: {} },
      processData() {},
      get(message) {
        if (message === "MSG") {
          return {
            TimeUS: new Float64Array(markerMessages.map(([time]) => time * 1_000_000)),
            Message: markerMessages.map(([, text]) => text)
          }
        }
        if (message === "PARM") {
          return {
            Name: ["Q_FRAME_CLASS"],
            Value: new Float32Array([1])
          }
        }
        return undefined
      },
      get_instance() {
        return undefined
      }
    }

    const profile: unknown = quadProfile
    const sections: unknown = sectionsConfiguration
    const metrics: unknown = metricsConfiguration
    validateSectionsConfiguration(sections, "sections.json")
    validateMetricsConfiguration(metrics, knownSections, "metrics.json")
    validateProfile(profile, metricCatalog, knownSections, knownMarkers, "vtol_quad_can.json")
    const result = analyzeDataflashLog(parser, {
      profile,
      sections,
      metrics
    })
    const computedFunctionNames = new Set(Object.keys(legacyComputedMetrics))
    expect(metricsConfiguration.metrics
      .filter((metric) => metric.kind === "computed")
      .every((metric) =>
        typeof metric.fn === "string" && computedFunctionNames.has(metric.fn)
      )).toBe(true)
    expect(result.metrics).toHaveLength(210)
    expect(result.metrics.filter((metric) => metric.status === "ERROR")).toEqual([])
    expect(result.metrics.find((metric) =>
      metric.section === "tr" && metric.metric === "transition_time"
    )).toMatchObject({ value: 15, status: "OK" })
  })
})
