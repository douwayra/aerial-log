import { matchesParameterExclusion } from "../params/parameter-comparator.js"
import type {
  ExecutableMetricDefinition,
  FlightMode,
  MetricEvaluation,
  MetricStatus,
  ParameterExclusion,
  SectionDefinition
} from "../types.js"

export interface ComparisonFlightInput {
  fileName: string
  profileId: string
  profileName: string
  profileVersion: number
  flightDurationSeconds: number | null
  flightMode: FlightMode
  metrics: readonly MetricEvaluation[]
  parameters: Record<string, number>
  referenceParamSummary?: {
    match: number
    mismatch: number
    missing: number
  }
}

export interface CompareFlightsOptions {
  sections: readonly SectionDefinition[]
  metrics: Record<string, ExecutableMetricDefinition>
  exclusions?: ParameterExclusion[]
}

export type MetricTrend = "REGRESSION" | "IMPROVED" | "CHANGED" | "SAME"

export interface MetricDiffRow {
  section: string
  sectionLabel: string
  metric: string
  label: string
  amKey: string
  unit: string
  decimals: number
  valueA: number | null
  valueB: number | null
  statusA: MetricStatus | null
  statusB: MetricStatus | null
  delta: number | null
  deltaPercent: number | null
  trend: MetricTrend
}

export type ParameterDiffStatus = "SAME" | "CHANGED" | "ADDED_IN_B" | "REMOVED_IN_B"

export interface ParameterDiffRow {
  name: string
  valueA: number | null
  valueB: number | null
  delta: number | null
  status: ParameterDiffStatus
  excluded: boolean
  exclusionReason?: string
}

export interface SectionComparisonSummary {
  section: string
  sectionLabel: string
  okA: number
  warnA: number
  alertA: number
  okB: number
  warnB: number
  alertB: number
  regressions: number
  improvements: number
  changed: number
}

export interface FlightComparisonSummary {
  durationA: number | null
  durationB: number | null
  durationDelta: number | null
  scoreA: number | null
  scoreB: number | null
  alertA: number
  alertB: number
  alertDelta: number
  warnA: number
  warnB: number
  warnDelta: number
  regressions: number
  improvements: number
  metricsChanged: number
  metricsSame: number
  paramsChanged: number
  paramsAddedInB: number
  paramsRemovedInB: number
  paramsExcludedChanged: number
}

export interface FlightComparisonResult {
  flightA: Omit<ComparisonFlightInput, "metrics" | "parameters">
  flightB: Omit<ComparisonFlightInput, "metrics" | "parameters">
  summary: FlightComparisonSummary
  sections: SectionComparisonSummary[]
  metrics: MetricDiffRow[]
  parameters: ParameterDiffRow[]
}

function metricKey(section: string, metric: string): string {
  return `${section}\u0000${metric}`
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

function severityRank(status: MetricStatus | null): number | null {
  switch (status) {
    case "OK":
      return 0
    case "WARN":
      return 1
    case "ALERT":
      return 2
    case "ERROR":
      return 3
    default:
      return null
  }
}

function valuesDiffer(left: number | null, right: number | null, decimals: number): boolean {
  if (left === null && right === null) return false
  if (left === null || right === null) return true
  const tolerance = Math.max(1e-9, Math.pow(10, -decimals) * 0.5)
  return Math.abs(right - left) > tolerance
}

function computeTrend(
  statusA: MetricStatus | null,
  statusB: MetricStatus | null,
  valueA: number | null,
  valueB: number | null,
  decimals: number
): MetricTrend {
  const rankA = severityRank(statusA)
  const rankB = severityRank(statusB)

  if (rankA !== null && rankB !== null) {
    if (rankB > rankA) return "REGRESSION"
    if (rankB < rankA) return "IMPROVED"
    return valuesDiffer(valueA, valueB, decimals) ? "CHANGED" : "SAME"
  }

  if (statusA !== statusB) return "CHANGED"
  return valuesDiffer(valueA, valueB, decimals) ? "CHANGED" : "SAME"
}

function computeHealthScore(metrics: readonly MetricEvaluation[]): number | null {
  let ok = 0
  let evaluated = 0
  for (const item of metrics) {
    if (item.status === "OK") {
      ok += 1
      evaluated += 1
    } else if (item.status === "WARN" || item.status === "ALERT" || item.status === "ERROR") {
      evaluated += 1
    }
  }
  return evaluated > 0 ? Math.round((ok / evaluated) * 100) : null
}

function countStatuses(metrics: readonly MetricEvaluation[]): { alert: number; warn: number } {
  let alert = 0
  let warn = 0
  for (const item of metrics) {
    if (item.status === "ALERT" || item.status === "ERROR") alert += 1
    else if (item.status === "WARN") warn += 1
  }
  return { alert, warn }
}

function compareParameterSet(
  paramsA: Record<string, number>,
  paramsB: Record<string, number>,
  exclusions: ParameterExclusion[]
): ParameterDiffRow[] {
  const names = new Set([...Object.keys(paramsA), ...Object.keys(paramsB)])
  const rows: ParameterDiffRow[] = []

  for (const name of [...names].sort(compareText)) {
    const hasA = Object.hasOwn(paramsA, name) && Number.isFinite(paramsA[name])
    const hasB = Object.hasOwn(paramsB, name) && Number.isFinite(paramsB[name])
    const valueA = hasA ? paramsA[name]! : null
    const valueB = hasB ? paramsB[name]! : null

    const exclusionReason = matchesParameterExclusion(name, exclusions)
    const excluded = exclusionReason !== null

    let status: ParameterDiffStatus
    let delta: number | null = null
    if (!hasA && hasB) {
      status = "ADDED_IN_B"
    } else if (hasA && !hasB) {
      status = "REMOVED_IN_B"
    } else if (hasA && hasB) {
      const fA = Math.fround(valueA!)
      const fB = Math.fround(valueB!)
      if (fA === fB) {
        status = "SAME"
        delta = 0
      } else {
        status = "CHANGED"
        delta = valueB! - valueA!
      }
    } else {
      continue
    }

    rows.push({
      name,
      valueA,
      valueB,
      delta,
      status,
      excluded,
      ...(exclusionReason ? { exclusionReason } : {})
    })
  }

  return rows
}

/**
 * Computes a complete differential comparison between two analyzed flights (A vs B),
 * covering metrics, section regressions/improvements, and embedded ArduPilot parameters.
 */
export function compareFlights(
  flightA: ComparisonFlightInput,
  flightB: ComparisonFlightInput,
  options: CompareFlightsOptions
): FlightComparisonResult {
  const sectionById = new Map(options.sections.map((section) => [section.id, section]))
  const sectionOrder = new Map(
    [...options.sections]
      .sort((left, right) => left.order - right.order)
      .map((section, index) => [section.id, index])
  )

  const mapA = new Map(flightA.metrics.map((item) => [metricKey(item.section, item.metric), item]))
  const mapB = new Map(flightB.metrics.map((item) => [metricKey(item.section, item.metric), item]))
  const allMetricKeys = new Set([...mapA.keys(), ...mapB.keys()])

  const metricRows: MetricDiffRow[] = []
  for (const compositeKey of allMetricKeys) {
    const evalA = mapA.get(compositeKey)
    const evalB = mapB.get(compositeKey)
    const sample = evalA ?? evalB!
    const sectionDef = sectionById.get(sample.section)
    const metricDef = options.metrics[sample.metric]
    const decimals = metricDef?.decimals ?? 2
    const valueA = evalA?.value ?? null
    const valueB = evalB?.value ?? null
    const statusA = evalA?.status ?? null
    const statusB = evalB?.status ?? null

    const hasNumericPair =
      valueA !== null && valueB !== null && Number.isFinite(valueA) && Number.isFinite(valueB)
    const delta = hasNumericPair ? valueB - valueA : null
    const deltaPercent = hasNumericPair && Math.abs(valueA) > 1e-9
      ? ((valueB - valueA) / Math.abs(valueA)) * 100
      : null

    metricRows.push({
      section: sample.section,
      sectionLabel: sectionDef?.label ?? sample.section,
      metric: sample.metric,
      label: metricDef?.label ?? sample.metric,
      amKey: metricDef?.amKey ?? "",
      unit: metricDef?.unit ?? "",
      decimals,
      valueA,
      valueB,
      statusA,
      statusB,
      delta,
      deltaPercent,
      trend: computeTrend(statusA, statusB, valueA, valueB, decimals)
    })
  }

  metricRows.sort((left, right) =>
    (sectionOrder.get(left.section) ?? Number.MAX_SAFE_INTEGER) -
      (sectionOrder.get(right.section) ?? Number.MAX_SAFE_INTEGER) ||
    compareText(left.metric, right.metric)
  )

  const sectionAccumulator = new Map<string, SectionComparisonSummary>()
  for (const row of metricRows) {
    let entry = sectionAccumulator.get(row.section)
    if (!entry) {
      entry = {
        section: row.section,
        sectionLabel: row.sectionLabel,
        okA: 0,
        warnA: 0,
        alertA: 0,
        okB: 0,
        warnB: 0,
        alertB: 0,
        regressions: 0,
        improvements: 0,
        changed: 0
      }
      sectionAccumulator.set(row.section, entry)
    }
    if (row.statusA === "OK") entry.okA += 1
    else if (row.statusA === "WARN") entry.warnA += 1
    else if (row.statusA === "ALERT" || row.statusA === "ERROR") entry.alertA += 1

    if (row.statusB === "OK") entry.okB += 1
    else if (row.statusB === "WARN") entry.warnB += 1
    else if (row.statusB === "ALERT" || row.statusB === "ERROR") entry.alertB += 1

    if (row.trend === "REGRESSION") entry.regressions += 1
    else if (row.trend === "IMPROVED") entry.improvements += 1
    if (row.trend !== "SAME") entry.changed += 1
  }

  const sections = [...sectionAccumulator.values()].sort(
    (left, right) =>
      (sectionOrder.get(left.section) ?? Number.MAX_SAFE_INTEGER) -
      (sectionOrder.get(right.section) ?? Number.MAX_SAFE_INTEGER)
  )

  const parameters = compareParameterSet(
    flightA.parameters,
    flightB.parameters,
    options.exclusions ?? []
  )

  const countsA = countStatuses(flightA.metrics)
  const countsB = countStatuses(flightB.metrics)
  const durationDelta =
    flightA.flightDurationSeconds !== null && flightB.flightDurationSeconds !== null
      ? flightB.flightDurationSeconds - flightA.flightDurationSeconds
      : null

  let regressions = 0
  let improvements = 0
  let metricsChanged = 0
  let metricsSame = 0
  for (const row of metricRows) {
    if (row.trend === "REGRESSION") regressions += 1
    else if (row.trend === "IMPROVED") improvements += 1
    if (row.trend === "SAME") metricsSame += 1
    else metricsChanged += 1
  }

  let paramsChanged = 0
  let paramsAddedInB = 0
  let paramsRemovedInB = 0
  let paramsExcludedChanged = 0
  for (const row of parameters) {
    if (row.status === "SAME") continue
    if (row.excluded) {
      paramsExcludedChanged += 1
      continue
    }
    if (row.status === "CHANGED") paramsChanged += 1
    else if (row.status === "ADDED_IN_B") paramsAddedInB += 1
    else if (row.status === "REMOVED_IN_B") paramsRemovedInB += 1
  }

  return {
    flightA: {
      fileName: flightA.fileName,
      profileId: flightA.profileId,
      profileName: flightA.profileName,
      profileVersion: flightA.profileVersion,
      flightDurationSeconds: flightA.flightDurationSeconds,
      flightMode: flightA.flightMode,
      ...(flightA.referenceParamSummary ? { referenceParamSummary: flightA.referenceParamSummary } : {})
    },
    flightB: {
      fileName: flightB.fileName,
      profileId: flightB.profileId,
      profileName: flightB.profileName,
      profileVersion: flightB.profileVersion,
      flightDurationSeconds: flightB.flightDurationSeconds,
      flightMode: flightB.flightMode,
      ...(flightB.referenceParamSummary ? { referenceParamSummary: flightB.referenceParamSummary } : {})
    },
    summary: {
      durationA: flightA.flightDurationSeconds,
      durationB: flightB.flightDurationSeconds,
      durationDelta,
      scoreA: computeHealthScore(flightA.metrics),
      scoreB: computeHealthScore(flightB.metrics),
      alertA: countsA.alert,
      alertB: countsB.alert,
      alertDelta: countsB.alert - countsA.alert,
      warnA: countsA.warn,
      warnB: countsB.warn,
      warnDelta: countsB.warn - countsA.warn,
      regressions,
      improvements,
      metricsChanged,
      metricsSame,
      paramsChanged,
      paramsAddedInB,
      paramsRemovedInB,
      paramsExcludedChanged
    },
    sections,
    metrics: metricRows,
    parameters
  }
}

function csvCell(value: string | number | null): string {
  if (value === null) return ""
  const text = String(value)
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

/**
 * Serializes a flight comparison result to CSV (metrics + parameter diffs).
 */
export function serializeFlightComparisonCsv(comparison: FlightComparisonResult): string {
  const lines = [
    [
      "type",
      "section_or_group",
      "id_or_param",
      "label",
      "unit",
      "value_a",
      "status_a",
      "value_b",
      "status_b",
      "delta",
      "delta_percent",
      "trend_or_diff"
    ].join(",")
  ]

  for (const row of comparison.metrics) {
    lines.push([
      "metric",
      csvCell(row.sectionLabel),
      csvCell(row.metric),
      csvCell(row.label),
      csvCell(row.unit),
      row.valueA === null ? "" : row.valueA.toFixed(row.decimals),
      csvCell(row.statusA),
      row.valueB === null ? "" : row.valueB.toFixed(row.decimals),
      csvCell(row.statusB),
      row.delta === null ? "" : row.delta.toFixed(row.decimals),
      row.deltaPercent === null ? "" : row.deltaPercent.toFixed(1),
      csvCell(row.trend)
    ].join(","))
  }

  for (const row of comparison.parameters) {
    if (row.status === "SAME") continue
    lines.push([
      "parameter",
      row.excluded ? "excluded" : "parameter",
      csvCell(row.name),
      csvCell(row.exclusionReason ?? ""),
      "",
      row.valueA === null ? "" : String(row.valueA),
      "",
      row.valueB === null ? "" : String(row.valueB),
      "",
      row.delta === null ? "" : String(row.delta),
      "",
      csvCell(row.status)
    ].join(","))
  }

  return `${lines.join("\n")}\n`
}

/**
 * Serializes a flight comparison result to formatted JSON.
 */
export function serializeFlightComparisonJson(comparison: FlightComparisonResult): string {
  return `${JSON.stringify(comparison, null, 2)}\n`
}
