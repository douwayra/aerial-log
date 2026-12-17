import type {
  Criterion,
  ExecutableMetricDefinition,
  MetricEvaluation,
  ParameterComparison,
  ParameterReference,
  SectionDefinition,
  SectionWindow
} from "../types.js"

export interface ExportMetadata {
  fastlogVersion: string
  profileId: string
  profileVersion: number
}

export interface ResultExportInput {
  metadata: ExportMetadata
  metrics: Record<string, ExecutableMetricDefinition>
  criteria: Criterion[]
  sections: SectionDefinition[]
  windows: SectionWindow[]
  results: MetricEvaluation[]
  timeReader?: Record<string, number | null>
  prfText?: string
  parameterResults?: readonly ParameterComparison[]
}

interface EnrichedResult {
  result: MetricEvaluation
  metric: ExecutableMetricDefinition
  criterion: Criterion
}

function key(section: string, metric: string): string {
  return `${section}\u0000${metric}`
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

function sortedResults(input: ResultExportInput): EnrichedResult[] {
  const criteria = new Map(input.criteria.map((criterion) => [
    key(criterion.section, criterion.metric),
    criterion
  ]))
  const sectionOrder = new Map(
    [...input.sections]
      .sort((left, right) => left.order - right.order)
      .map((section, index) => [section.id, index])
  )

  return [...input.results]
    .map((result) => {
      const metric = input.metrics[result.metric]
      const criterion = criteria.get(key(result.section, result.metric))
      if (!metric) throw new Error(`Cannot export unknown metric "${result.metric}".`)
      if (!criterion) {
        throw new Error(
          `Cannot export metric "${result.metric}" without a criterion for section "${result.section}".`
        )
      }
      if (!input.sections.some((section) => section.id === result.section)) {
        throw new Error(`Cannot export unknown section "${result.section}".`)
      }
      return { result, metric, criterion }
    })
    .sort((left, right) =>
      (sectionOrder.get(left.result.section) ?? Number.MAX_SAFE_INTEGER) -
        (sectionOrder.get(right.result.section) ?? Number.MAX_SAFE_INTEGER) ||
      compareText(left.result.metric, right.result.metric)
    )
}

function formattedValue(value: number | null, decimals: number): string {
  if (value === null) return "n/a"
  if (!Number.isFinite(value)) throw new Error("Cannot export a non-finite metric value.")
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 12) {
    throw new Error(`Invalid decimals setting "${decimals}".`)
  }
  return value.toFixed(decimals)
}

function csvCell(value: string | number | null): string {
  if (value === null) return ""
  const text = String(value)
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

function normalizeText(text: string): string {
  return text.replace(/\r\n?/g, "\n")
}

export function serializeResultsJson(input: ResultExportInput): string {
  const results = sortedResults(input).map(({ result, metric, criterion }) => ({
    section: result.section,
    metric: result.metric,
    amKey: metric.amKey ?? metric.id,
    value: result.value,
    unit: metric.unit ?? "",
    min: criterion.min,
    max: criterion.max,
    enabled: criterion.enabled,
    severity: criterion.severity,
    status: result.status,
    nSamples: result.nSamples,
    ...(criterion.note === undefined ? {} : { note: criterion.note }),
    ...(result.reason === undefined ? {} : { reason: result.reason })
  }))
  const sections = [...input.windows]
    .sort((left, right) =>
      (input.sections.find((section) => section.id === left.section)?.order ?? Number.MAX_SAFE_INTEGER) -
      (input.sections.find((section) => section.id === right.section)?.order ?? Number.MAX_SAFE_INTEGER)
    )
    .map((window) => ({
      id: window.section,
      label: input.sections.find((section) => section.id === window.section)?.label ?? window.section,
      start: window.start,
      end: window.end,
      status: window.status,
      missingMarkers: window.missingMarkers,
      ...(window.reason === undefined ? {} : { reason: window.reason })
    }))
  const markers = Object.fromEntries(
    Object.entries(input.timeReader ?? {}).sort(([left], [right]) => compareText(left, right))
  )

  return JSON.stringify({
    metadata: {
      fastlogVersion: input.metadata.fastlogVersion,
      profileId: input.metadata.profileId,
      profileVersion: input.metadata.profileVersion
    },
    markers,
    sections,
    results
  }, null, 2) + "\n"
}

export function serializeResultsCsv(input: ResultExportInput): string {
  const header = [
    "fastlog_version",
    "profile_id",
    "profile_version",
    "section",
    "metric",
    "am_key",
    "value",
    "unit",
    "min",
    "max",
    "status",
    "severity",
    "n_samples",
    "note",
    "reason"
  ]
  const rows = sortedResults(input).map(({ result, metric, criterion }) => [
    input.metadata.fastlogVersion,
    input.metadata.profileId,
    input.metadata.profileVersion,
    result.section,
    result.metric,
    metric.amKey ?? metric.id,
    formattedValue(result.value, metric.decimals ?? 2),
    metric.unit ?? "",
    criterion.min,
    criterion.max,
    result.status,
    criterion.severity,
    result.nSamples,
    criterion.note ?? "",
    result.reason ?? ""
  ])
  return [header, ...rows]
    .map((row) => row.map(csvCell).join(","))
    .join("\n") + "\n"
}

function formatParameterReference(reference: ParameterReference): string {
  if (reference.mode === "ignore") return "ignore"
  if (reference.mode === "exact") return String(reference.value)
  if (reference.mode === "list") return reference.values.join("|")
  const tol = typeof reference.tol === "number"
    ? String(reference.tol)
    : `${reference.tol.relativePercent}%`
  return `${reference.value} ±${tol}`
}

export function serializeAm(input: ResultExportInput): string {
  const profileText = input.prfText === undefined ? "" : normalizeText(input.prfText)
  const lines: string[] = []
  lines.push(
    `fastlog_version : ${input.metadata.fastlogVersion}`,
    `profile_id : ${input.metadata.profileId}`,
    `profile_version : ${input.metadata.profileVersion}`
  )

  const timeEntries = Object.entries(input.timeReader ?? {}).sort(([left], [right]) =>
    compareText(left, right)
  )
  if (timeEntries.length > 0) {
    lines.push("Time Reader")
    for (const [label, time] of timeEntries) {
      lines.push(`ti_${label} : ${time === null ? "n/a" : formattedValue(time, 2)}`)
    }
  }

  const windows = new Map(input.windows.map((window) => [window.section, window]))
  const sections = [...input.sections].sort((left, right) => left.order - right.order)
  const results = sortedResults(input)
  for (const section of sections) {
    const window = windows.get(section.id)
    if (!window || window.status !== "ACTIVE") continue
    const sectionResults = results.filter((item) => item.result.section === section.id)
    const parameterDiffs = section.id === "pm"
      ? (input.parameterResults ?? []).filter((item) =>
          item.status === "MISMATCH" || item.status === "MISSING"
        )
      : []
    if (sectionResults.length === 0 && parameterDiffs.length === 0) continue
    lines.push(section.label)
    for (const { result, metric, criterion } of sectionResults) {
      if (!criterion.enabled || result.status === "DISABLED") continue
      if (result.status === "NA") {
        lines.push(`${section.amPrefix}${metric.amKey ?? metric.id} : n/a`)
        continue
      }
      if (result.status === "ERROR") {
        lines.push(`${section.amPrefix}${metric.amKey ?? metric.id} : error`)
        continue
      }
      if (result.value === null) {
        throw new Error(
          `Metric "${result.metric}" has status "${result.status}" but no numeric value.`
        )
      }

      const metricKey = `${section.amPrefix}${metric.amKey ?? metric.id}`
      lines.push(`${metricKey} : ${formattedValue(result.value, metric.decimals ?? 2)}`)
      lines.push(`${metricKey}_a : ${result.status}`)
    }
    for (const diff of parameterDiffs) {
      const actualText = diff.actual === null ? "missing" : String(diff.actual)
      const refText = formatParameterReference(diff.expected)
      const keyName = `${section.amPrefix}${diff.name}`
      lines.push(`${keyName} : ${actualText} (ref ${refText})`)
      lines.push(`${keyName}_a : ALERT`)
    }
  }

  const profileSeparator = profileText.length > 0 && !profileText.endsWith("\n") ? "\n" : ""
  return profileText + profileSeparator + lines.join("\n") + "\n"
}
