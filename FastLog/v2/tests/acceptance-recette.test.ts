import { describe, expect, it } from "vitest"
import metricsConfiguration from "../config/metrics.json" with { type: "json" }
import exclusions from "../config/param-exclusions.json" with { type: "json" }
import sectionsConfiguration from "../config/sections.json" with { type: "json" }
import octaProfile from "../profiles/vtol_octa_coax_can.json" with { type: "json" }
import quadProfile from "../profiles/vtol_quad_can.json" with { type: "json" }
import { validateProfile } from "../src/config/validate-profile.js"
import { toMetricCatalog } from "../src/config/config-store.js"
import { suggestProfileForLog } from "../src/roles/role-derivation.js"
import { analyzeDataflashLog } from "../src/worker/dataflash-analysis.js"
import type { DataflashParserLike } from "../src/worker/dataflash-worker-runtime.js"
import type { DroneProfile, MetricsConfiguration, SectionsConfiguration } from "../src/types.js"

const sections = sectionsConfiguration as SectionsConfiguration
const metrics = metricsConfiguration as MetricsConfiguration
const knownSections = new Set(sections.sections.map((s) => s.id))
const knownMarkers = new Set([...sections.markers.map((m) => m.id), ...sections.computedMarkers])
const catalog = toMetricCatalog(metrics)

describe("acceptance scenarios (§15 T-03..T-11 & PO-3)", () => {
  it("T-05: marks coaxial metrics NA without error when vtol_upper is removed from Octa profile", () => {
    const octaWithoutUpper: DroneProfile = structuredClone(octaProfile as DroneProfile)
    delete octaWithoutUpper.roles.vtol_upper

    const parser: DataflashParserLike = {
      messageTypes: { MSG: {}, RCOU: {}, RCO2: {} },
      processData() {},
      get(msg) {
        if (msg === "MSG") {
          return {
            TimeUS: new Float64Array([1, 10, 20, 30, 40].map((t) => t * 1_000_000)),
            Message: ["Throttle armed", "1 VTOLTakeoff", "Mission: 2 WP", "VTOL position2 started", "Throttle disarmed"]
          }
        }
        return undefined
      },
      get_instance(msg, _inst, field) {
        if ((msg === "RCOU" || msg === "RCO2") && field === "TimeUS") {
          return new Float64Array([10, 15].map((t) => t * 1_000_000))
        }
        if ((msg === "RCOU" && /^C[5-8]$/.test(field)) || (msg === "RCO2" && /^C1[5-8]$/.test(field))) {
          return new Float32Array([1500, 1550])
        }
        return undefined
      }
    }

    const result = analyzeDataflashLog(parser, { profile: octaWithoutUpper, sections, metrics })
    expect(result.metrics.filter((m) => m.status === "ERROR")).toEqual([])
    expect(result.metrics.find((m) => m.section === "to" && m.metric === "rcou_vtol_upper_avg")?.status).toBe("NA")
    expect(result.metrics.find((m) => m.section === "to" && m.metric === "rcou_coax_deseq_avg")?.status).toBe("NA")
  })

  it("T-06: marks ab and cr_ret as MISSING_PHASE when VTOL airbrake marker is absent", () => {
    const parser: DataflashParserLike = {
      messageTypes: { MSG: {} },
      processData() {},
      get(msg) {
        if (msg === "MSG") {
          return {
            TimeUS: new Float64Array([1, 2, 10, 15, 18, 60, 70].map((t) => t * 1_000_000)),
            Message: [
              "Throttle armed",
              "1 VTOLTakeoff",
              "Mission: 2 WP",
              "Transition done",
              "Set airspeed",
              "VTOL position2 started",
              "Throttle disarmed"
            ]
          }
        }
        return undefined
      },
      get_instance() { return undefined }
    }

    const result = analyzeDataflashLog(parser, { profile: quadProfile as DroneProfile, sections, metrics })
    expect(result.phases.missingMarkers).toContain("airbrake")
    expect(result.phases.sections.find((s) => s.section === "ab")).toMatchObject({ status: "MISSING_PHASE" })
    expect(result.phases.sections.find((s) => s.section === "cr_ret")).toMatchObject({ status: "MISSING_PHASE" })
  })

  it("T-09: counts out-of-tolerance parameter in pm section with ALERT status", () => {
    const profile: DroneProfile = {
      ...(quadProfile as DroneProfile),
      referenceParams: { Q_FRAME_CLASS: { mode: "exact", value: 1 } }
    }
    const parser: DataflashParserLike = {
      messageTypes: { MSG: {}, PARM: {} },
      processData() {},
      get(msg) {
        if (msg === "MSG") {
          return { TimeUS: new Float64Array([1_000_000]), Message: ["Throttle armed"] }
        }
        if (msg === "PARM") {
          return { Name: ["Q_FRAME_CLASS"], Value: new Float32Array([4]) }
        }
        return undefined
      },
      get_instance() { return undefined }
    }

    const result = analyzeDataflashLog(parser, {
      profile,
      sections,
      metrics,
      parameterExclusions: exclusions
    })
    expect(result.parameters.find((p) => p.name === "Q_FRAME_CLASS")?.status).toBe("MISMATCH")
    expect(result.metrics.find((m) => m.section === "pm" && m.metric === "warnings")).toMatchObject({
      value: 1,
      status: "ALERT"
    })
  })

  it("T-11: rejects invalid profile JSON when criterion min >= max", () => {
    const bad = structuredClone(quadProfile as DroneProfile)
    bad.criteria[0]!.min = 500
    bad.criteria[0]!.max = 100
    expect(() => validateProfile(bad, catalog, knownSections, knownMarkers, "bad.json")).toThrow(/min.*max/i)
  })

  it("PO-3: suggests matching profile from Q_FRAME_CLASS and motor count", () => {
    const profiles = [quadProfile as DroneProfile, octaProfile as DroneProfile]
    expect(suggestProfileForLog(profiles, { Q_FRAME_CLASS: 4 }, "vtol_quad_can")).toMatchObject({
      profileId: "vtol_octa_coax_can"
    })
    expect(suggestProfileForLog(profiles, { Q_FRAME_CLASS: 4 }, "vtol_octa_coax_can")).toBeNull()
  })
})
