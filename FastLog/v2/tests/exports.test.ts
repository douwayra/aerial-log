import { describe, expect, it } from "vitest"
import {
  serializeAm,
  serializeResultsCsv,
  serializeResultsJson
} from "../src/export/results.js"
import type { ResultExportInput } from "../src/export/results.js"

const input: ResultExportInput = {
  metadata: {
    fastlogVersion: "2.0.0",
    profileId: "vtol_quad_can",
    profileVersion: 14
  },
  prfText: "Drone ID : 123\r\nDestination : Test\r\n",
  timeReader: {
    "VTOL Takeoff": 1325.4,
    "Transition done": null
  },
  metrics: {
    battery_current_max: {
      id: "battery_current_max",
      label: "Courant max",
      amKey: "batt0_curr_max",
      kind: "simple",
      source: { role: "bat_vtol", field: "Curr" },
      stat: { kind: "max" },
      unit: "A",
      decimals: 2,
      sections: ["tr"]
    },
    warning_metric: {
      id: "warning_metric",
      label: "Alerte",
      kind: "simple",
      source: { role: "bat_vtol", field: "Curr" },
      stat: { kind: "max" },
      sections: ["tr"]
    },
    disabled_metric: {
      id: "disabled_metric",
      label: "Disabled",
      kind: "simple",
      source: { role: "bat_vtol", field: "Curr" },
      stat: { kind: "max" },
      sections: ["tr"]
    },
    error_metric: {
      id: "error_metric",
      label: "Error",
      kind: "simple",
      source: { role: "bat_vtol", field: "Curr" },
      stat: { kind: "max" },
      sections: ["tr"]
    },
    na_metric: {
      id: "na_metric",
      label: "NA",
      kind: "simple",
      source: { role: "bat_vtol", field: "Curr" },
      stat: { kind: "max" },
      sections: ["tr"]
    },
    unavailable_metric: {
      id: "unavailable_metric",
      label: "Unavailable",
      kind: "simple",
      source: { role: "bat_vtol", field: "Curr" },
      stat: { kind: "max" },
      sections: ["cr_away"]
    }
  },
  criteria: [
    { section: "tr", metric: "battery_current_max", min: null, max: 10, enabled: true, severity: "ALERT" },
    { section: "tr", metric: "warning_metric", min: null, max: 3, enabled: true, severity: "WARN", note: "note, with \"quote\"" },
    { section: "tr", metric: "disabled_metric", min: null, max: 10, enabled: false, severity: "ALERT" },
    { section: "tr", metric: "error_metric", min: null, max: 10, enabled: true, severity: "ALERT" },
    { section: "tr", metric: "na_metric", min: null, max: 10, enabled: true, severity: "ALERT" },
    { section: "cr_away", metric: "unavailable_metric", min: null, max: 10, enabled: true, severity: "ALERT" }
  ],
  sections: [
    { id: "cr_away", label: "Croisière aller", order: 20, type: "markers", amPrefix: "ca_" },
    { id: "tr", label: "Transition", order: 10, type: "markers", amPrefix: "tr_" }
  ],
  windows: [
    { section: "cr_away", start: null, end: null, status: "MISSING_PHASE", missingMarkers: ["payload_drop"] },
    { section: "tr", start: 10, end: 20, status: "ACTIVE", missingMarkers: [] }
  ],
  results: [
    { section: "cr_away", metric: "unavailable_metric", value: null, nSamples: 0, status: "NA", reason: "phase-missing" },
    { section: "tr", metric: "warning_metric", value: 5.555, nSamples: 10, status: "WARN" },
    { section: "tr", metric: "battery_current_max", value: 1.2345, nSamples: 10, status: "OK" },
    { section: "tr", metric: "disabled_metric", value: null, nSamples: 0, status: "DISABLED" },
    { section: "tr", metric: "error_metric", value: null, nSamples: 0, status: "ERROR", reason: "computed failure" },
    { section: "tr", metric: "na_metric", value: null, nSamples: 0, status: "NA", reason: "no-samples" }
  ]
}

describe("result exporters", () => {
  it("writes deterministic AM output with legacy keys and only supported status lines", () => {
    const output = serializeAm(input)
    expect(output).toBe([
      "Drone ID : 123",
      "Destination : Test",
      "fastlog_version : 2.0.0",
      "profile_id : vtol_quad_can",
      "profile_version : 14",
      "Time Reader",
      "ti_Transition done : n/a",
      "ti_VTOL Takeoff : 1325.40",
      "Transition",
      "tr_batt0_curr_max : 1.23",
      "tr_batt0_curr_max_a : OK",
      "tr_error_metric : error",
      "tr_na_metric : n/a",
      "tr_warning_metric : 5.55",
      "tr_warning_metric_a : WARN",
      ""
    ].join("\n"))
    expect(output).not.toContain("tr_error_metric_a")
    expect(output).not.toContain("tr_disabled_metric")
    expect(output).not.toContain("ca_unavailable_metric")
    expect(serializeAm({ ...input, prfText: "profile\n\n" }))
      .toContain("profile\n\nfastlog_version")
  })

  it("writes one CSV row per metric with deterministic metadata and proper escaping", () => {
    const output = serializeResultsCsv(input)
    expect(output.startsWith(
      "fastlog_version,profile_id,profile_version,section,metric,am_key,value,unit,min,max,status,severity,n_samples,note,reason\n"
    )).toBe(true)
    expect(output).toContain("2.0.0,vtol_quad_can,14,tr,battery_current_max,batt0_curr_max,1.23,A,,10,OK,ALERT,10,,\n")
    expect(output).toContain('"note, with ""quote"""')
    expect(output).toContain("2.0.0,vtol_quad_can,14,cr_away,unavailable_metric,unavailable_metric,n/a,,,10,NA,ALERT,0,,phase-missing\n")
  })

  it("writes JSON with profile version, missing section details, and raw values", () => {
    const output = serializeResultsJson(input)
    expect(output).toContain('"profileVersion": 14')
    expect(output).toContain('"missingMarkers": [\n        "payload_drop"')
    expect(output).toContain('"value": 1.2345')
    expect(serializeResultsJson(input)).toBe(output)
  })

  it("rejects inconsistent statuses instead of exporting success-shaped values", () => {
    const invalid: ResultExportInput = {
      ...input,
      results: [{ section: "tr", metric: "battery_current_max", value: null, nSamples: 1, status: "OK" }]
    }
    expect(() => serializeAm(invalid)).toThrow(/but no numeric value/)
  })

  it("lists mismatched and missing parameters in the pm section of .am (EF-PAR-06)", () => {
    const pmInput: ResultExportInput = {
      ...input,
      sections: [...input.sections, { id: "pm", label: "Paramètres", order: 30, type: "params", amPrefix: "pm_" }],
      windows: [...input.windows, { section: "pm", start: null, end: null, status: "ACTIVE", missingMarkers: [] }],
      parameterResults: [
        { name: "Q_FRAME_CLASS", expected: { mode: "exact", value: 1 }, actual: 4, status: "MISMATCH" },
        { name: "BATT_MONITOR", expected: { mode: "exact", value: 8 }, actual: null, status: "MISSING" },
        { name: "ARSPD_TYPE", expected: { mode: "exact", value: 2 }, actual: 2, status: "MATCH" }
      ]
    }
    const output = serializeAm(pmInput)
    expect(output).toContain("Paramètres\npm_Q_FRAME_CLASS : 4 (ref 1)\npm_Q_FRAME_CLASS_a : ALERT\n")
    expect(output).toContain("pm_BATT_MONITOR : missing (ref 8)\npm_BATT_MONITOR_a : ALERT\n")
    expect(output).not.toContain("pm_ARSPD_TYPE")
  })
})
