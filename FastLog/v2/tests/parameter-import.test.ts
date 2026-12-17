import { describe, expect, it } from "vitest"
import {
  parseBinaryParameters,
  parseParameterFile,
  toParameterReferences
} from "../src/params/parameter-import.js"

describe("parseParameterFile", () => {
  it("parses Mission Planner comma and whitespace formats with multi-value lists", () => {
    const parameters = parseParameterFile(
      "# ignored comment\nQ_FRAME_CLASS,4\nQ_ASSIST_SPEED,15,17\nTRIM_THROTTLE 68\n",
      "mission-planner"
    )
    expect(parameters).toEqual({
      Q_FRAME_CLASS: [4],
      Q_ASSIST_SPEED: [15, 17],
      TRIM_THROTTLE: [68]
    })
  })

  it("reads parameter name and value from QGroundControl columns three and four", () => {
    expect(parseParameterFile(
      "# Vehicle-Id Component-Id Name Value Type\n1\t1\tQ_FRAME_CLASS\t4\t9\n",
      "qgroundcontrol"
    )).toEqual({ Q_FRAME_CLASS: [4] })
  })

  it("rejects empty values, duplicates, and invalid numbers", () => {
    expect(() => parseParameterFile("Q_FRAME_CLASS,", "mission-planner")).toThrow(/value is missing/)
    expect(() => parseParameterFile("A,1\nA,2", "mission-planner")).toThrow(/duplicate parameter/)
    expect(() => parseParameterFile("A,NaN", "mission-planner")).toThrow(/not a finite numeric value/)
  })
})

describe("parseBinaryParameters", () => {
  it("keeps the last PARM value and converts imports into exact or list modes", () => {
    const parsed = parseBinaryParameters(
      ["Q_FRAME_CLASS", "Q_FRAME_CLASS", "Q_ASSIST_SPEED", "Q_ASSIST_SPEED"],
      [1, 4, 15, 17]
    )
    expect(parsed).toEqual({ Q_FRAME_CLASS: [4], Q_ASSIST_SPEED: [17] })
    expect(toParameterReferences(parsed)).toEqual({
      Q_FRAME_CLASS: { mode: "exact", value: 4 },
      Q_ASSIST_SPEED: { mode: "exact", value: 17 }
    })
  })

  it("rejects mismatched PARM columns", () => {
    expect(() => parseBinaryParameters(["A"], [])).toThrow(/different lengths/)
  })
})
