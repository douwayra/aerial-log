import { describe, expect, it, vi } from "vitest"
import metricsConfiguration from "../config/metrics.json" with { type: "json" }
import sectionsConfiguration from "../config/sections.json" with { type: "json" }
import quadProfile from "../profiles/vtol_quad_can.json" with { type: "json" }
import { processBatchEntries, type BatchBinEntry } from "../src/batch/batch-processor.js"
import {
  buildFlightAuthorizationReport,
  renderFlightAuthorizationHtml
} from "../src/batch/flight-authorization.js"
import type { DroneProfile, MetricsConfiguration, SectionsConfiguration } from "../src/types.js"

const profile = quadProfile as DroneProfile
const sections = sectionsConfiguration as SectionsConfiguration
const metrics = metricsConfiguration as MetricsConfiguration

describe("batch processor and flight authorization (EF-EXP-03..07)", () => {
  it("skips bins without .prf and respects skipExistingAm mode (T-12, T-13)", async () => {
    const written = new Map<string, string>()
    const entries: BatchBinEntry[] = [
      {
        relativePath: "2026-12-10 08-00-00.bin",
        fileName: "2026-12-10 08-00-00.bin",
        hasPrf: true,
        hasAm: false,
        readBytes: async () => new ArrayBuffer(4),
        readPrfText: async () => "Drone ID : DR-01\nDestination : Base\n",
        writeAm: async (content) => { written.set("2026-12-10 08-00-00.am", content) }
      },
      {
        relativePath: "2026-12-10 09-00-00.bin",
        fileName: "2026-12-10 09-00-00.bin",
        hasPrf: false,
        hasAm: false,
        readBytes: async () => new ArrayBuffer(4),
        readPrfText: async () => "",
        writeAm: async () => {}
      },
      {
        relativePath: "2026-12-10 10-00-00.bin",
        fileName: "2026-12-10 10-00-00.bin",
        hasPrf: true,
        hasAm: true,
        readBytes: async () => new ArrayBuffer(4),
        readPrfText: async () => "Drone ID : DR-02\n",
        writeAm: async () => { throw new Error("Must not overwrite existing .am") }
      }
    ]

    const analyzeBin = vi.fn(async () => ({
      phases: {
        flightMode: "transition" as const,
        markers: {
          vtol_takeoff: { id: "vtol_takeoff", time: 10, times: [10], messageIndex: 0 }
        },
        sections: [{ section: "tr", start: 10, end: 20, status: "ACTIVE" as const, missingMarkers: [] }],
        missingMarkers: []
      },
      metrics: [{ section: "tr", metric: "transition_time", value: 25, nSamples: 1, status: "ALERT" as const }],
      parameters: [],
      flightDurationSeconds: 120
    }))

    const report = await processBatchEntries(entries, { analyzeBin }, {
      profile,
      sections,
      metrics,
      fastlogVersion: "2.0.0",
      skipExistingAm: true
    })

    expect(report.totalFound).toBe(3)
    expect(report.processed).toBe(1)
    expect(report.skippedNoPrf).toBe(1)
    expect(report.skippedExistingAm).toBe(1)
    expect(report.errors).toBe(0)
    expect(analyzeBin).toHaveBeenCalledOnce()

    const am = written.get("2026-12-10 08-00-00.am")
    expect(am).toContain("Drone ID : DR-01")
    expect(am).toContain("profile_id : vtol_quad_can")
    expect(am).toContain("tr_transition_time : 25.00")
    expect(am).toContain("tr_transition_time_a : ALERT")
  })

  it("builds and renders a flight authorization sheet from .am files (T-14)", () => {
    const authReport = buildFlightAuthorizationReport([
      {
        fileName: "2026-12-15 10-00-00.am",
        content: [
          "Drone ID : DR-42",
          "TOP : Site Nord",
          "Destination : Zone Sud",
          "Flight Time : 45 min",
          "profile_id : vtol_quad_can",
          "profile_version : 1",
          "Transition",
          "tr_transition_time : 25.00",
          "tr_transition_time_a : ALERT",
          "tr_batt0_curr_max : 72.00",
          "tr_batt0_curr_max_a : OK"
        ].join("\n")
      }
    ], {
      criteria: profile.criteria,
      metrics: Object.fromEntries(metrics.metrics.map((m) => [m.id, m])),
      sections: sections.sections,
      generatedAt: "17/12/2026 11:00"
    })

    expect(authReport.top).toBe("Site Nord")
    expect(authReport.flights).toHaveLength(1)
    expect(authReport.flights[0]!.alerts).toHaveLength(1)
    expect(authReport.flights[0]!.alerts[0]).toMatchObject({
      key: "tr_transition_time",
      value: "25.00",
      severity: "ALERT",
      thresholdText: "10<_<18"
    })

    const html = renderFlightAuthorizationHtml(authReport, { pilotName: "Jean" })
    expect(html).toContain("DEMANDE D’AUTORISATION DE DÉCOLLAGE")
    expect(html).toContain("DR-42")
    expect(html).toContain("tr_transition_time (10&lt;_&lt;18) : 25.00 [ALERT]")
  })
})
