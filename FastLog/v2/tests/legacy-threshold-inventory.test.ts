import { describe, expect, it } from "vitest"
import inventory from "../config/legacy-thresholds.json" with { type: "json" }

describe("legacy threshold inventory", () => {
  it("preserves all historical threshold keys without duplicate section entries", () => {
    expect(inventory.status).toBe("inventory-only-not-an-active-profile")
    expect(inventory.thresholds).toHaveLength(162)
    const keys = inventory.thresholds.map(({ section, metric }) => `${section}\u0000${metric}`)
    expect(new Set(keys).size).toBe(keys.length)
  })

  it("retains the original section, metric, and nullable bound values", () => {
    expect(inventory.thresholds).toContainEqual({
      section: "tr",
      metric: "batt0_curr_max",
      min: 65,
      max: 85
    })
    expect(inventory.thresholds).toContainEqual({
      section: "pr",
      metric: "palier_tas",
      min: null,
      max: null
    })
  })
})
