import { describe, expect, it } from "vitest"
import { detectPhases } from "../src/phases/phase-detector.js"
import type { LogMessage, MarkerDefinition, SectionDefinition } from "../src/types.js"

const markers: MarkerDefinition[] = [
  { id: "armed", text: "Throttle armed", occurrence: "last", before: "vtol_takeoff" },
  { id: "vtol_takeoff", text: "1 VTOLTakeoff", occurrence: "first", after: "armed" },
  { id: "transition_start", text: "Mission: 2 WP", occurrence: "first", after: "vtol_takeoff" },
  { id: "transition_end", text: "Transition done", occurrence: "first", after: "transition_start" },
  { id: "cruise_start", text: "Set airspeed", occurrence: "first", after: "transition_start" },
  { id: "payload_drop", text: "SetServo", occurrence: "last", after: "cruise_start" },
  { id: "airbrake", text: "VTOL airbrake", occurrence: "last", after: "cruise_start" },
  { id: "vtol_land", text: "VTOL position2 started", occurrence: "last", after: "airbrake" },
  { id: "disarmed", text: "Throttle disarmed", occurrence: "last", after: "vtol_land" },
  { id: "lane_switch", text: "lane switch", occurrence: "all" }
]

const sections: SectionDefinition[] = [
  {
    id: "to",
    label: "VTOL TakeOff",
    order: 1,
    type: "markers",
    amPrefix: "to_",
    start: { markers: ["vtol_takeoff"], strategy: "first-available" },
    end: { markers: ["transition_start"], strategy: "first-available" }
  },
  {
    id: "tr",
    label: "Transition",
    order: 2,
    type: "markers",
    amPrefix: "tr_",
    start: { markers: ["transition_start"], strategy: "first-available" },
    end: { markers: ["cruise_start", "transition_end"], strategy: "max" }
  },
  {
    id: "cr_away",
    label: "Croisière aller",
    order: 3,
    type: "markers",
    amPrefix: "cr_",
    condition: { markerExists: "payload_drop" },
    start: { markers: ["cruise_start"], strategy: "first-available" },
    end: { markers: ["payload_drop"], strategy: "first-available" }
  },
  {
    id: "cr_ret",
    label: "Croisière retour",
    order: 4,
    type: "markers",
    amPrefix: "cr_",
    start: { markers: ["payload_drop", "cruise_start"], strategy: "first-available" },
    end: { markers: ["airbrake"], strategy: "first-available" }
  },
  {
    id: "pr_ret",
    label: "Palier retour",
    order: 5,
    type: "algorithm",
    algorithm: "plateau",
    sourceSection: "cr_ret",
    amPrefix: "pr_"
  }
]

const messages: LogMessage[] = [
  { time: 1, text: "Throttle armed" },
  { time: 4, text: "1 VTOLTakeoff" },
  { time: 5, text: "Throttle armed" },
  { time: 10, text: "Mission: 2 WP" },
  { time: 14, text: "Set airspeed" },
  { time: 16, text: "Transition done" },
  { time: 20, text: "SetServo payload" },
  { time: 22, text: "SetServo payload retry" },
  { time: 40, text: "VTOL airbrake" },
  { time: 50, text: "VTOL position2 started" },
  { time: 60, text: "Throttle disarmed" },
  { time: 30, text: "lane switch" }
].sort((left, right) => left.time - right.time)

function runDetection(log = messages, overrides = {}) {
  return detectPhases(log, markers, sections, {
    enabledSections: new Set(sections.map((section) => section.id)),
    markerOverrides: overrides
  })
}

describe("detectPhases", () => {
  it("finds ordered markers, applies occurrence rules, and calculates section windows", () => {
    const result = runDetection()
    expect(result.flightMode).toBe("transition")
    expect(result.markers.armed?.time).toBe(1)
    expect(result.markers.payload_drop?.time).toBe(22)
    expect(result.markers.lane_switch?.times).toEqual([30])
    expect(result.sections.find((section) => section.section === "to")).toMatchObject({
      start: 4,
      end: 10,
      status: "ACTIVE"
    })
    expect(result.sections.find((section) => section.section === "tr")).toMatchObject({
      start: 10,
      end: 16,
      status: "ACTIVE"
    })
    expect(result.sections.find((section) => section.section === "cr_away")).toMatchObject({
      start: 14,
      end: 22,
      status: "ACTIVE"
    })
  })

  it("uses cruise start when a payload-drop marker is absent", () => {
    const noDrop = messages.filter((message) => !message.text.includes("SetServo"))
    const result = runDetection(noDrop)
    expect(result.sections.find((section) => section.section === "cr_away")?.status).toBe("DISABLED")
    expect(result.sections.find((section) => section.section === "cr_ret")).toMatchObject({
      start: 14,
      end: 40,
      status: "ACTIVE"
    })
  })

  it("marks dependent sections missing when a required phase marker is absent", () => {
    const missingAirbrake = messages.filter((message) => !message.text.includes("VTOL airbrake"))
    const result = runDetection(missingAirbrake)
    expect(result.sections.find((section) => section.section === "cr_ret")).toMatchObject({
      status: "MISSING_PHASE",
      missingMarkers: ["airbrake"]
    })
    expect(result.missingMarkers).toContain("airbrake")
  })

  it("applies profile marker text overrides and honors disabled sections", () => {
    const result = detectPhases(messages, markers, sections, {
      enabledSections: new Set(["to"]),
      markerOverrides: { transition_start: { text: "Mission: 2 WP" } }
    })
    expect(result.sections.find((section) => section.section === "to")?.status).toBe("ACTIVE")
    expect(result.sections.find((section) => section.section === "tr")).toMatchObject({
      status: "DISABLED",
      reason: "section-disabled"
    })
  })

  it("rejects out-of-order log messages instead of producing invalid windows", () => {
    expect(() => runDetection([
      { time: 2, text: "first" },
      { time: 1, text: "second" }
    ])).toThrow(/timestamps are out of order/)
  })
})
