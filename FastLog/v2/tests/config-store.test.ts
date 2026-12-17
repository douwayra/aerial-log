import { describe, expect, it } from "vitest"
import metricsConfiguration from "../config/metrics.json" with { type: "json" }
import exclusions from "../config/param-exclusions.json" with { type: "json" }
import sectionsConfiguration from "../config/sections.json" with { type: "json" }
import quadProfile from "../profiles/vtol_quad_can.json" with { type: "json" }
import { ConfigStore, formatCriterionThreshold } from "../src/config/config-store.js"

describe("ConfigStore and threshold formatting", () => {
  it("formats criterion thresholds consistently with EF-CRI-07", () => {
    expect(formatCriterionThreshold({ min: 65, max: 85 }, "A")).toBe("65<_<85 A")
    expect(formatCriterionThreshold({ min: null, max: 85 }, "A")).toBe("<85 A")
    expect(formatCriterionThreshold({ min: 5.05, max: null }, "V")).toBe(">5.05 V")
    expect(formatCriterionThreshold({ min: null, max: null }, "")).toBe("libre")
  })

  it("enforces maxProfiles limit, versions saves, and copies criteria", () => {
    const store = new ConfigStore(
      sectionsConfiguration,
      metricsConfiguration,
      [quadProfile],
      exclusions,
      { maxProfiles: 2, now: () => "2026-12-17T10:00:00Z" }
    )

    const copy = store.duplicateProfile("vtol_quad_can", "custom_profile", "Profil C", "Testeur")
    expect(copy.version).toBe(1)
    expect(store.listProfiles()).toHaveLength(2)

    expect(() => store.duplicateProfile("vtol_quad_can", "third", "Troisième"))
      .toThrow(/Limite de 2 profil/)

    const updated = store.saveProfile(
      { ...copy, description: "Modifié" },
      { author: "Testeur", summary: "Mise à jour test" }
    )
    expect(updated.version).toBe(2)
    expect(updated.changelog.at(-1)).toEqual({
      version: 2,
      date: "2026-12-17",
      author: "Testeur",
      summary: "Mise à jour test"
    })

    const exported = store.exportProfileJson("custom_profile")
    store.deleteProfile("custom_profile")
    const reimported = store.importProfileJson(exported, "custom_profile.json")
    expect(reimported.version).toBe(2)
    expect(reimported.description).toBe("Modifié")
  })

  it("adds simple/group/formula metrics without modifying code and rejects computed", () => {
    const store = new ConfigStore(sectionsConfiguration, metricsConfiguration, [quadProfile], exclusions)
    const next = store.addMetric({
      id: "custom_bat_volt_avg",
      label: "Tension moyenne croisière",
      kind: "simple",
      source: { role: "bat_cruise", field: "Volt" },
      stat: { kind: "avg" },
      unit: "V",
      decimals: 2,
      sections: ["ff"]
    })
    expect(next.metrics.some((m) => m.id === "custom_bat_volt_avg")).toBe(true)

    expect(() => store.addMetric({
      id: "bad_computed",
      label: "Bad",
      kind: "computed",
      fn: "transition_time",
      sections: ["tr"]
    })).toThrow(/computed/)
  })
})
