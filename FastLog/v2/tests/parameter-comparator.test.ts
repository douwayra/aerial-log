import { describe, expect, it } from "vitest"
import { compareParameters } from "../src/params/parameter-comparator.js"
import type { ParameterExclusion, ParameterReference } from "../src/types.js"

const exclusions: ParameterExclusion[] = [{
  id: "calibration",
  patterns: ["INS_ACC*OFFS*"],
  reason: "device calibration"
}]

describe("compareParameters", () => {
  it("compares numeric exact, list, absolute tolerance, and relative tolerance values", () => {
    const references: Record<string, ParameterReference> = {
      EXACT: { mode: "exact", value: 0.1 },
      LIST: { mode: "list", values: [1, 2] },
      ABSOLUTE: { mode: "tolerance", value: 10, tol: 0.5 },
      RELATIVE: { mode: "tolerance", value: 100, tol: { relativePercent: 1 } }
    }
    const result = compareParameters({
      EXACT: Math.fround(0.1),
      LIST: 2,
      ABSOLUTE: 10.5,
      RELATIVE: 101
    }, references)
    expect(result.map(({ status }) => status)).toEqual(["MATCH", "MATCH", "MATCH", "MATCH"])
  })

  it("reports mismatches, missing values, explicit ignores, and exclusion reasons", () => {
    const references: Record<string, ParameterReference> = {
      DIFFERENT: { mode: "exact", value: 4 },
      ABSENT: { mode: "exact", value: 1 },
      IGNORED: { mode: "ignore" },
      INS_ACC1OFFS_X: { mode: "exact", value: 0 }
    }
    const result = compareParameters({ DIFFERENT: 3, INS_ACC1OFFS_X: 99 }, references, exclusions)
    expect(result.map(({ name, status }) => [name, status])).toEqual([
      ["ABSENT", "MISSING"],
      ["DIFFERENT", "MISMATCH"],
      ["IGNORED", "IGNORED"],
      ["INS_ACC1OFFS_X", "IGNORED"]
    ])
    expect(result[3]?.reason).toBe("device calibration")
  })

  it("rejects non-finite numeric comparisons instead of treating them as mismatches", () => {
    expect(() =>
      compareParameters(
        { PARAM: Number.POSITIVE_INFINITY },
        { PARAM: { mode: "exact", value: 1 } }
      )
    ).toThrow(/non-finite value/)
  })
})
