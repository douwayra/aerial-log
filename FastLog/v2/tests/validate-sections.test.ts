import { describe, expect, it } from "vitest"
import sections from "../config/sections.json" with { type: "json" }
import { ConfigValidationError } from "../src/config/validate-criteria.js"
import { validateSectionsConfiguration } from "../src/config/validate-sections.js"

describe("validateSectionsConfiguration", () => {
  it("accepts the default marker and section configuration", () => {
    expect(() => validateSectionsConfiguration(sections, "config/sections.json")).not.toThrow()
  })

  it("accepts computed markers referenced by section boundaries", () => {
    expect(sections.computedMarkers).toContain("altitude_peak")
    expect(() => validateSectionsConfiguration(sections, "config/sections.json")).not.toThrow()
  })

  it("rejects unknown boundary markers with a configuration path", () => {
    const invalid = structuredClone(sections)
    invalid.sections[0]!.start!.markers = ["not_configured"]
    try {
      validateSectionsConfiguration(invalid, "config/sections.json")
      throw new Error("expected validation to fail")
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigValidationError)
      expect((error as Error).message).toContain("config/sections.json/sections/0")
      expect((error as Error).message).toContain('unknown marker "not_configured"')
    }
  })

  it("rejects algorithm sections that precede their source section", () => {
    const invalid = structuredClone(sections)
    invalid.sections.find((section) => section.id === "fh")!.order = 5
    expect(() =>
      validateSectionsConfiguration(invalid, "config/sections.json")
    ).toThrow(/source section "ff" must have a lower order/)
  })
})
