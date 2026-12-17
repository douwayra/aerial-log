import { getFormulaDependencies } from "../metrics/formula.js"
import { compareParameters } from "../params/parameter-comparator.js"
import { detectPhases } from "../phases/phase-detector.js"
import { runMetricEngine } from "../metrics/metric-engine.js"
import { legacyComputedMetrics } from "../metrics/legacy-computed.js"
import { resolveMetricSources } from "../roles/role-resolver.js"
import type {
  BoundaryMode,
  DroneProfile,
  ExecutableMetricDefinition,
  MetricDataSource,
  MetricEvaluation,
  ParameterComparison,
  ParameterExclusion,
  PhaseDetectionResult,
  SectionsConfiguration,
  MetricsConfiguration,
  TimeSample
} from "../types.js"
import type { DataflashParserLike } from "./dataflash-worker-runtime.js"

export interface DataflashAnalysisInput {
  profile: DroneProfile
  sections: SectionsConfiguration
  metrics: MetricsConfiguration
  parameterExclusions?: ParameterExclusion[]
  boundary?: BoundaryMode
  plateauThreshold?: number
}

export interface DataflashAnalysisResult {
  phases: PhaseDetectionResult
  metrics: MetricEvaluation[]
  parameters: ParameterComparison[]
  flightDurationSeconds: number | null
}

export interface MetricSeriesTrace {
  label: string
  samples: TimeSample[]
}

export interface MetricSeriesRequestInput {
  metricId: string
  profile: DroneProfile
  metrics: MetricsConfiguration
  maxPoints?: number
}

export interface MetricSeriesResult {
  metricId: string
  traces: MetricSeriesTrace[]
}

function readSamples(
  parser: DataflashParserLike,
  message: string,
  instance: number | null,
  field: string
): TimeSample[] | undefined {
  let targetMessage = message
  let times = parser.get_instance(targetMessage, instance, "TimeUS")
  let values = parser.get_instance(targetMessage, instance, field)

  // ArduPilot splits RCOU channels >= 15 into RCO2 (C15..C28) and RCO3 (C29+)
  if ((!times || !values) && message === "RCOU") {
    const channelMatch = /^C(\d+)$/.exec(field)
    const channel = channelMatch ? Number(channelMatch[1]) : 0
    if (channel >= 15) {
      targetMessage = channel >= 29 ? "RCO3" : "RCO2"
      times = parser.get_instance(targetMessage, instance, "TimeUS")
      values = parser.get_instance(targetMessage, instance, field)
    }
  }
  if (!times || !values) return undefined

  const samples: TimeSample[] = []
  const count = Math.min(times.length, values.length)
  for (let index = 0; index < count; index += 1) {
    const time = Number(times[index]) / 1_000_000
    const value = Number(values[index])
    if (Number.isFinite(time) && Number.isFinite(value)) samples.push({ time, value })
  }
  return samples
}

function computedMarkers(
  parser: DataflashParserLike,
  markerIds: string[]
): Record<string, number> {
  const markers: Record<string, number> = {}
  if (!markerIds.includes("altitude_peak")) return markers

  const samples = readSamples(parser, "TERR", null, "CHeight")
  if (!samples?.length) return markers
  let peak = samples[0]!
  for (const sample of samples.slice(1)) {
    if (sample.value > peak.value) peak = sample
  }
  markers.altitude_peak = peak.time
  return markers
}

function readActualParameters(parser: DataflashParserLike): Record<string, number> {
  const message = parser.get("PARM")
  if (!message?.Name || !message.Value) return {}
  const values: Record<string, number> = {}
  const count = Math.min(message.Name.length, message.Value.length)
  for (let index = 0; index < count; index += 1) {
    const name = message.Name[index]
    const value = Number(message.Value[index])
    if (typeof name === "string" && name.length > 0 && Number.isFinite(value)) {
      values[name] = value
    }
  }
  return values
}

function computePlateauBounds(
  samples: readonly TimeSample[] | undefined,
  start: number,
  end: number,
  threshold: number
): { start: number; end: number } | null {
  if (!samples || start >= end) return null
  let bestStart: number | null = null
  let bestEnd: number | null = null
  let currentStart: number | null = null
  let currentEnd: number | null = null

  for (const sample of samples) {
    if (sample.time < start || sample.time > end) continue
    if (Math.abs(sample.value) < threshold) {
      if (currentStart === null) currentStart = sample.time
      currentEnd = sample.time
      if (bestStart === null || currentEnd - currentStart > bestEnd! - bestStart) {
        bestStart = currentStart
        bestEnd = currentEnd
      }
    } else {
      currentStart = null
      currentEnd = null
    }
  }
  if (bestStart === null || bestEnd === null || bestStart >= bestEnd) return null
  return { start: bestStart, end: bestEnd }
}

export function analyzeDataflashLog(
  parser: DataflashParserLike,
  input: DataflashAnalysisInput
): DataflashAnalysisResult {
  const logMessages = parser.get("MSG")
  const messageTimes = logMessages?.TimeUS
  const messageTexts = logMessages?.Message
  const markers = messageTimes && messageTexts
    ? Array.from({ length: Math.min(messageTimes.length, messageTexts.length) }, (_, index) => ({
        time: Number(messageTimes[index]) / 1_000_000,
        text: String(messageTexts[index] ?? "")
      })).filter((message) => Number.isFinite(message.time))
    : []

  const phases = detectPhases(
    markers,
    input.sections.markers,
    input.sections.sections,
    {
      enabledSections: new Set(input.profile.sectionsEnabled),
      markerOverrides: input.profile.markerOverrides,
      computedMarkers: computedMarkers(parser, input.sections.computedMarkers)
    }
  )

  const seriesCache = new Map<string, TimeSample[] | undefined>()
  const data: MetricDataSource = {
    readSeries(message, instance, field) {
      const key = `${message}\u0000${instance ?? ""}\u0000${field}`
      if (!seriesCache.has(key)) {
        seriesCache.set(key, readSamples(parser, message, instance, field))
      }
      return seriesCache.get(key)
    }
  }

  // Refine algorithm="plateau" sections (pr_away, pr_ret) to their actual level-flight window
  const plateauThreshold = input.plateauThreshold ?? 0.1
  const sectionDefById = new Map(input.sections.sections.map((section) => [section.id, section]))
  for (const window of phases.sections) {
    const def = sectionDefById.get(window.section)
    if (
      def?.type === "algorithm" &&
      def.algorithm === "plateau" &&
      window.status === "ACTIVE" &&
      window.start !== null &&
      window.end !== null
    ) {
      const plateau = computePlateauBounds(
        data.readSeries("TECS", null, "dhdem"),
        window.start,
        window.end,
        plateauThreshold
      )
      if (plateau) {
        window.start = plateau.start
        window.end = plateau.end
      } else {
        window.status = "MISSING_PHASE"
        window.start = null
        window.end = null
        window.reason = "plateau-not-found"
      }
    }
  }
  const metricCatalog: Record<string, ExecutableMetricDefinition> = Object.fromEntries(
    input.metrics.metrics.map((metric) => [metric.id, metric])
  )
  const parameterResults = compareParameters(
    readActualParameters(parser),
    input.profile.referenceParams,
    input.parameterExclusions ?? []
  )
  const metricResults = runMetricEngine({
    metrics: metricCatalog,
    criteria: input.profile.criteria,
    sections: phases.sections,
    roles: input.profile.roles,
    data,
    computed: legacyComputedMetrics,
    markers: phases.markers,
    parameterResults,
    ...(input.boundary === undefined ? {} : { boundary: input.boundary }),
    ...(input.plateauThreshold === undefined ? {} : { plateauThreshold: input.plateauThreshold })
  })

  const flightStart = phases.markers.vtol_takeoff?.time ?? markers[0]?.time ?? null
  const flightEnd = phases.markers.disarmed?.time ?? markers.at(-1)?.time ?? null
  const flightDurationSeconds =
    flightStart !== null && flightEnd !== null && flightEnd >= flightStart
      ? flightEnd - flightStart
      : null

  return {
    phases,
    metrics: metricResults,
    parameters: parameterResults,
    flightDurationSeconds
  }
}

function downsample(samples: TimeSample[], maxPoints: number): TimeSample[] {
  if (samples.length <= maxPoints || maxPoints < 2) return samples
  const step = (samples.length - 1) / (maxPoints - 1)
  const out: TimeSample[] = []
  for (let index = 0; index < maxPoints; index += 1) {
    out.push(samples[Math.round(index * step)]!)
  }
  return out
}

export function extractMetricSeries(
  parser: DataflashParserLike,
  input: MetricSeriesRequestInput
): MetricSeriesResult {
  const metric = input.metrics.metrics.find((item) => item.id === input.metricId)
  if (!metric) return { metricId: input.metricId, traces: [] }
  const maxPoints = input.maxPoints ?? 2500
  const scale = metric.scale ?? 1
  const traces: MetricSeriesTrace[] = []

  const addTrace = (label: string, message: string, instance: number | null, field: string) => {
    const raw = readSamples(parser, message, instance, field)
    if (!raw || raw.length === 0) return
    const scaled = scale === 1 ? raw : raw.map((s) => ({ time: s.time, value: s.value * scale }))
    traces.push({ label, samples: downsample(scaled, maxPoints) })
  }

  if (metric.kind === "simple" || metric.kind === "group") {
    const sources = resolveMetricSources(metric.source, input.profile.roles) ?? []
    for (const source of sources) {
      const inst = source.instance === null ? "" : `[${source.instance}]`
      addTrace(`${source.message}${inst}.${source.field}`, source.message, source.instance, source.field)
    }
    return { metricId: input.metricId, traces }
  }

  if (metric.kind === "formula") {
    const seen = new Set<string>()
    const queue = getFormulaDependencies(metric.expr)
    while (queue.length > 0) {
      const depId = queue.shift()!
      if (seen.has(depId)) continue
      seen.add(depId)
      const dep = input.metrics.metrics.find((item) => item.id === depId)
      if (!dep) continue
      if (dep.kind === "simple" || dep.kind === "group") {
        const sources = resolveMetricSources(dep.source, input.profile.roles) ?? []
        for (const source of sources) {
          const inst = source.instance === null ? "" : `[${source.instance}]`
          addTrace(`${dep.id}: ${source.message}${inst}.${source.field}`, source.message, source.instance, source.field)
        }
      } else if (dep.kind === "formula") {
        queue.push(...getFormulaDependencies(dep.expr))
      }
    }
    return { metricId: input.metricId, traces }
  }

  const key = metric.amKey ?? metric.id
  if (metric.kind === "computed") {
    if (metric.fn === "track_delta") {
      if (key.includes("Pitch")) {
        addTrace("ATT.Pitch", "ATT", null, "Pitch")
        addTrace("ATT.DesPitch", "ATT", null, "DesPitch")
      } else if (key.includes("Roll")) {
        addTrace("ATT.Roll", "ATT", null, "Roll")
        addTrace("ATT.DesRoll", "ATT", null, "DesRoll")
      } else if (key.includes("Yaw")) {
        addTrace("ATT.Yaw", "ATT", null, "Yaw")
        addTrace("ATT.DesYaw", "ATT", null, "DesYaw")
      } else if (key.includes("-h_")) {
        addTrace("TECS.h", "TECS", null, "h")
        addTrace("TECS.hdem", "TECS", null, "hdem")
      } else if (key.includes("-sp_")) {
        addTrace("TECS.sp", "TECS", null, "sp")
        addTrace("TECS.spdem", "TECS", null, "spdem")
      }
    } else if (metric.fn === "palier") {
      addTrace("TECS.dhdem", "TECS", null, "dhdem")
      addTrace("TECS.spdem", "TECS", null, "spdem")
    } else if (metric.fn === "arsp_delta") {
      for (const role of ["arsp_pri", "arsp_sec"]) {
        for (const source of resolveMetricSources({ role, field: "Airspeed" }, input.profile.roles) ?? []) {
          addTrace(`${role} (${source.message}[${source.instance}])`, source.message, source.instance, source.field)
        }
      }
    } else if (metric.fn === "transition_alt" || metric.fn === "ffh") {
      for (const source of resolveMetricSources({ role: "rfnd_main", field: "Dist" }, input.profile.roles) ?? []) {
        addTrace(`RFND[${source.instance}].Dist`, source.message, source.instance, source.field)
      }
      addTrace("TERR.CHeight", "TERR", null, "CHeight")
    } else if (metric.fn === "consperkm") {
      for (const source of resolveMetricSources({ role: "bat_cruise", field: "Curr" }, input.profile.roles) ?? []) {
        addTrace(`BAT[${source.instance}].Curr`, source.message, source.instance, source.field)
      }
    } else if (metric.fn === "rcou_ctrl1_extreme") {
      addTrace("RCOU.C1", "RCOU", null, "C1")
    }
  }

  return { metricId: input.metricId, traces }
}
