import { describe, expect, it } from "vitest"
import metricsConfiguration from "../config/metrics.json" with { type: "json" }
import exclusions from "../config/param-exclusions.json" with { type: "json" }
import sectionsConfiguration from "../config/sections.json" with { type: "json" }
import octaProfile from "../profiles/vtol_octa_coax_can.json" with { type: "json" }
import quadProfile from "../profiles/vtol_quad_can.json" with { type: "json" }
import { BrowserConfigStore } from "../src/config/browser-store.js"
import type { DroneProfile, MetricsConfiguration, SectionsConfiguration } from "../src/types.js"

describe("BrowserConfigStore (zero-dependency UI store)", () => {
  it("manages 3 profiles max, versions saves, copies criteria, and adds catalog metrics", () => {
    const store = new BrowserConfigStore(
      sectionsConfiguration as SectionsConfiguration,
      metricsConfiguration as MetricsConfiguration,
      [quadProfile as DroneProfile, octaProfile as DroneProfile],
      exclusions,
      3
    )

    expect(store.listProfiles()).toHaveLength(2)
    const p3 = store.duplicateProfile("vtol_quad_can", "custom_3", "Profil 3")
    expect(p3.version).toBe(1)
    expect(store.listProfiles()).toHaveLength(3)
    expect(() => store.duplicateProfile("vtol_quad_can", "custom_4", "Profil 4")).toThrow(/Limite de 3 profils/)

    const updated = store.saveProfile({ ...p3, description: "Test" }, "Maj test")
    expect(updated.version).toBe(2)

    store.addMetric({
      id: "custom_vcc_avg",
      label: "Vcc moyenne",
      kind: "simple",
      source: { message: "POWR", instance: null, field: "Vcc" },
      stat: { kind: "avg" },
      unit: "V",
      decimals: 2,
      sections: ["ff"]
    })
    expect(store.getMetrics().metrics.some((m) => m.id === "custom_vcc_avg")).toBe(true)

    const packJson = store.exportWorkspacePackJson("custom_3")
    const targetStore = new BrowserConfigStore(
      sectionsConfiguration as SectionsConfiguration,
      metricsConfiguration as MetricsConfiguration,
      [quadProfile as DroneProfile, octaProfile as DroneProfile],
      exclusions,
      3
    )

    expect(() => targetStore.importWorkspacePackJson('{"format":"wrong"}')).toThrow(/fastlog-v2-pack/)
    const summary = targetStore.importWorkspacePackJson(packJson, "team-pack.json")
    expect(summary.activeProfileId).toBe("custom_3")
    expect(summary.profileCount).toBe(3)
    expect(targetStore.getMetrics().metrics.some((m) => m.id === "custom_vcc_avg")).toBe(true)
    expect(targetStore.getProfile("custom_3").version).toBe(2)
  })
})
