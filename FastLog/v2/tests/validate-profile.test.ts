import { describe, expect, it } from "vitest"
import { ConfigValidationError } from "../src/config/validate-criteria.js"
import { validateProfile } from "../src/config/validate-profile.js"
import type { DroneProfile, MetricCatalog } from "../src/types.js"

const catalog: MetricCatalog = {
  battery_current_max: {
    id: "battery_current_max",
    label: "Courant batterie max",
    sections: ["tr"]
  }
}
const knownSections = new Set(["tr", "ff"])
const knownMarkers = new Set(["transition_start"])
const profile: DroneProfile = {
  id: "vtol_quad_can",
  name: "VTOL Quad classique CAN",
  description: "Profil de référence.",
  frame: { vtolMotors: 4, layout: "quad_x", qFrameClass: 1 },
  firmware: "ArduPlane 4.5.7",
  version: 1,
  changelog: [{
    version: 1,
    date: "2026-12-16",
    author: "FastLog",
    summary: "Création du profil."
  }],
  roles: {
    bat_vtol: { kind: "instance", message: "BAT", instance: 1 },
    vtol_front: { kind: "channels", message: "RCOU", instance: null, channels: ["C5", "C7"] }
  },
  sectionsEnabled: ["tr", "ff"],
  markerOverrides: { transition_start: { text: "Mission: 2 WP", occurrence: "first" } },
  criteria: [{
    section: "tr",
    metric: "battery_current_max",
    min: 65,
    max: 85,
    enabled: true,
    severity: "ALERT"
  }],
  referenceParams: {
    Q_FRAME_CLASS: { mode: "exact", value: 1 },
    Q_M_THST_HOVER: { mode: "tolerance", value: 0.3, tol: 0.05 },
    Q_ASSIST_SPEED: { mode: "list", values: [15, 17] },
    COMPASS_OFS_X: { mode: "ignore" }
  }
}

describe("validateProfile", () => {
  it("accepts profile roles, criteria, marker overrides, and parameter modes", () => {
    expect(() =>
      validateProfile(profile, catalog, knownSections, knownMarkers, "profiles/quad.json")
    ).not.toThrow()
  })

  it("rejects unknown enabled sections and marker overrides with file paths", () => {
    expect(() =>
      validateProfile(
        { ...profile, sectionsEnabled: ["not_configured"] },
        catalog,
        knownSections,
        knownMarkers,
        "profiles/quad.json"
      )
    ).toThrow(/profiles\/quad.json\/sectionsEnabled\/0/)
    expect(() =>
      validateProfile(
        { ...profile, markerOverrides: { not_configured: { text: "marker" } } },
        catalog,
        knownSections,
        knownMarkers,
        "profiles/quad.json"
      )
    ).toThrow(/unknown marker/)
  })

  it("rejects invalid limits before a profile can be used", () => {
    const invalid: DroneProfile = {
      ...profile,
      criteria: [{ ...profile.criteria[0]!, min: 85, max: 65 }]
    }
    expect(() =>
      validateProfile(invalid, catalog, knownSections, knownMarkers, "profiles/quad.json")
    ).toThrow(/min must be less than max/)
  })

  it("reports JSON Schema errors with the profile filename", () => {
    try {
      validateProfile(
        { ...profile, id: "Invalid Profile" },
        catalog,
        knownSections,
        knownMarkers,
        "profiles/quad.json"
      )
      throw new Error("expected profile validation to fail")
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigValidationError)
      expect((error as Error).message).toContain("profiles/quad.json")
    }
  })
})
