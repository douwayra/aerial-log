import { describe, expect, it } from "vitest"
import metricsConfiguration from "../config/metrics.json" with { type: "json" }
import sectionsConfiguration from "../config/sections.json" with { type: "json" }
import octaProfile from "../profiles/vtol_octa_coax_can.json" with { type: "json" }
import quadProfile from "../profiles/vtol_quad_can.json" with { type: "json" }
import { analyzeDataflashLog, extractMetricSeries } from "../src/worker/dataflash-analysis.js"
import type { DataflashParserLike } from "../src/worker/dataflash-worker-runtime.js"
import type { DroneProfile, MetricsConfiguration, SectionsConfiguration } from "../src/types.js"

const sections = sectionsConfiguration as SectionsConfiguration
const metrics = metricsConfiguration as MetricsConfiguration

describe("vertical-only mode (§7.3), plateau refinement, and formula series", () => {
  it("activates vclimb/vdesc when transition_start is absent and evaluates VTOL criteria", () => {
    const msgs = [
      [5, "Throttle armed"],
      [50, "Throttle disarmed"]
    ] as const
    const parser: DataflashParserLike = {
      messageTypes: { MSG: {}, TERR: {}, "BAT[1]": {}, RCOU: {}, QTUN: {} },
      processData() {},
      get(name) {
        if (name === "MSG") {
          return {
            TimeUS: new Float64Array(msgs.map(([t]) => t * 1_000_000)),
            Message: msgs.map(([, m]) => m)
          }
        }
        return undefined
      },
      get_instance(message, instance, field) {
        const times = new Float64Array([5, 25, 50].map((t) => t * 1_000_000))
        if (field === "TimeUS") return times
        if (message === "TERR" && field === "CHeight") return new Float32Array([0, 40, 2])
        if (message === "BAT" && instance === 1 && field === "Volt") return new Float32Array([48, 46, 45])
        if (message === "BAT" && instance === 1 && field === "Curr") return new Float32Array([50, 90, 45])
        if (message === "RCOU" && /^C[5-8]$/.test(field)) return new Float32Array([1500, 1600, 1450])
        if (message === "QTUN" && field === "CRt") return new Float32Array([1.5, 0, -2])
        if (message === "QTUN" && field === "ThO") return new Float32Array([0.4, 0.45, 0.38])
        return undefined
      }
    }

    const result = analyzeDataflashLog(parser, {
      profile: quadProfile as DroneProfile,
      sections,
      metrics
    })

    expect(result.phases.flightMode).toBe("vertical-only")
    expect(result.phases.sections.find((s) => s.section === "vclimb")).toMatchObject({
      status: "ACTIVE",
      start: 5,
      end: 25
    })
    expect(result.phases.sections.find((s) => s.section === "vdesc")).toMatchObject({
      status: "ACTIVE",
      start: 25,
      end: 50
    })
    expect(result.phases.sections.find((s) => s.section === "to")?.status).toBe("DISABLED")
    expect(result.metrics.find((m) => m.section === "vclimb" && m.metric === "bat_vtol_curr_max"))
      .toMatchObject({ value: 90, status: "OK" })
    expect(result.metrics.find((m) => m.section === "vdesc" && m.metric === "qtun_crt_min"))
      .toMatchObject({ value: -2, status: "OK" })
  })

  it("refines plateau window for pr_ret and extracts formula dependency traces including RCO2", () => {
    const msgs = [
      [1, "Throttle armed"],
      [2, "1 VTOLTakeoff"],
      [10, "Mission: 2 WP"],
      [15, "Transition done"],
      [18, "Set airspeed"],
      [50, "VTOL airbrake"],
      [60, "VTOL position2 started"],
      [70, "Throttle disarmed"]
    ] as const
    const parser: DataflashParserLike = {
      messageTypes: { MSG: {}, TECS: {}, "BAT[0]": {}, RCOU: {}, RCO2: {} },
      processData() {},
      get(name) {
        if (name === "MSG") {
          return {
            TimeUS: new Float64Array(msgs.map(([t]) => t * 1_000_000)),
            Message: msgs.map(([, m]) => m)
          }
        }
        return undefined
      },
      get_instance(message, instance, field) {
        if (message === "TECS") {
          if (field === "TimeUS") return new Float64Array([18, 20, 30, 40, 45].map((t) => t * 1_000_000))
          if (field === "dhdem") return new Float32Array([2, 0.01, 0.02, 0.01, 1.5])
        }
        if (message === "BAT" && instance === 0) {
          if (field === "TimeUS") return new Float64Array([18, 25, 35, 45].map((t) => t * 1_000_000))
          if (field === "Curr") return new Float32Array([50, 22, 24, 50])
        }
        if (message === "RCOU" && /^C[5-8]$/.test(field)) {
          return field === "TimeUS"
            ? new Float64Array([2, 3].map((t) => t * 1_000_000))
            : new Float32Array([1500, 1520])
        }
        if (message === "RCOU" && field === "TimeUS") {
          return new Float64Array([2, 3].map((t) => t * 1_000_000))
        }
        if (message === "RCO2" && (field === "TimeUS" || /^C1[5-8]$/.test(field))) {
          return field === "TimeUS"
            ? new Float64Array([2, 3].map((t) => t * 1_000_000))
            : new Float32Array([1510, 1530])
        }
        return undefined
      }
    }

    const result = analyzeDataflashLog(parser, {
      profile: quadProfile as DroneProfile,
      sections,
      metrics
    })

    expect(result.phases.sections.find((s) => s.section === "pr_ret")).toMatchObject({
      status: "ACTIVE",
      start: 20,
      end: 40
    })
    expect(result.metrics.find((m) => m.section === "pr_ret" && m.metric === "bat_cruise_curr_avg"))
      .toMatchObject({ value: 23, status: "OK" })

    const formulaSeries = extractMetricSeries(parser, {
      metricId: "rcou_coax_deseq_avg",
      profile: octaProfile as DroneProfile,
      metrics
    })
    expect(formulaSeries.traces).toHaveLength(8)
    expect(formulaSeries.traces.some((t) => t.label.includes("RCOU.C15"))).toBe(true)
  })
})
