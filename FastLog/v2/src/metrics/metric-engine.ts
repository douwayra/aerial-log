import { evaluateFormula } from "./formula.js"
import { resolveMetricSources } from "../roles/role-resolver.js"
import { evaluateMetric } from "../evaluator.js"
import type {
  BoundaryMode,
  ComputedMetricDefinition,
  Criterion,
  DetectedMarker,
  ExecutableMetricDefinition,
  GroupMetricDefinition,
  MetricComputedValue,
  MetricDataSource,
  MetricEvaluation,
  MetricStatistic,
  ParameterComparison,
  ProfileRoles,
  SectionWindow,
  TimeSample
} from "../types.js"

export interface ComputedMetricContext {
  metric: ComputedMetricDefinition
  section: SectionWindow
  roles: ProfileRoles
  data: MetricDataSource
  getMetric(metricId: string): MetricComputedValue
  markers: Record<string, DetectedMarker>
  parameterResults: readonly ParameterComparison[]
  plateauThreshold?: number
}

export type ComputedMetricFunction = (context: ComputedMetricContext) => MetricComputedValue
export type ComputedMetricRegistry = Record<string, ComputedMetricFunction>

export interface MetricEngineInput {
  metrics: Record<string, ExecutableMetricDefinition>
  criteria: Criterion[]
  sections: SectionWindow[]
  roles: ProfileRoles
  data: MetricDataSource
  computed?: ComputedMetricRegistry
  markers?: Record<string, DetectedMarker>
  parameterResults?: readonly ParameterComparison[]
  boundary?: BoundaryMode
  plateauThreshold?: number
}

function testComparison(
  sample: number,
  operator: "<" | "<=" | ">" | ">=" | "==" | "!=",
  value: number
): boolean {
  switch (operator) {
    case "<": return sample < value
    case "<=": return sample <= value
    case ">": return sample > value
    case ">=": return sample >= value
    case "==": return sample === value
    case "!=": return sample !== value
  }
}

function minimum(values: number[]): number {
  let result = Number.POSITIVE_INFINITY
  for (const value of values) result = Math.min(result, value)
  return result
}

function maximum(values: number[]): number {
  let result = Number.NEGATIVE_INFINITY
  for (const value of values) result = Math.max(result, value)
  return result
}

export function calculateStatistic(
  inputSamples: readonly TimeSample[],
  statistic: MetricStatistic,
  section: SectionWindow
): MetricComputedValue {
  const samples = inputSamples
    .filter((sample) =>
      Number.isFinite(sample.time) &&
      Number.isFinite(sample.value) &&
      section.start !== null &&
      section.end !== null &&
      sample.time >= section.start &&
      sample.time <= section.end
    )
    .slice()
    .sort((left, right) => left.time - right.time)
  const values = samples.map((sample) => sample.value)
  if (values.length === 0) {
    return { value: null, nSamples: 0, roleAvailable: true }
  }

  let selected = values
  if (statistic.kind === "window_avg") {
    if (section.start === null || section.end === null) {
      return { value: null, nSamples: 0, roleAvailable: true }
    }
    const start = statistic.edge === "start"
      ? section.start
      : section.end - statistic.seconds
    const end = statistic.edge === "start"
      ? section.start + statistic.seconds
      : section.end
    selected = samples
      .filter((sample) => sample.time >= start && sample.time <= end)
      .map((sample) => sample.value)
  } else if (statistic.kind === "count") {
    return {
      value: values.filter((value) =>
        testComparison(value, statistic.operator, statistic.value)
      ).length,
      nSamples: values.length,
      roleAvailable: true
    }
  }

  if (selected.length === 0) {
    return { value: null, nSamples: 0, roleAvailable: true }
  }

  let value: number
  switch (statistic.kind) {
    case "min":
      value = minimum(selected)
      break
    case "max":
      value = maximum(selected)
      break
    case "avg":
    case "window_avg":
      value = selected.reduce((sum, item) => sum + item, 0) / selected.length
      break
    case "absmax":
      value = maximum(selected.map(Math.abs))
      break
    case "devmax": {
      const deviation = selected.reduce((largest, item) => {
        const current = item - statistic.reference
        return Math.abs(current) > Math.abs(largest) ? current : largest
      }, selected[0]! - statistic.reference)
      value = deviation
      break
    }
    case "first":
      value = selected[0]!
      break
    case "last":
      value = selected[selected.length - 1]!
      break
    case "range":
      value = maximum(selected) - minimum(selected)
      break
    case "percentile": {
      if (statistic.percentile < 0 || statistic.percentile > 100) {
        throw new Error("Percentile must be between 0 and 100.")
      }
      const sorted = [...selected].sort((left, right) => left - right)
      const rank = Math.max(0, Math.ceil(statistic.percentile / 100 * sorted.length) - 1)
      value = sorted[rank]!
      break
    }
  }

  if (!Number.isFinite(value)) {
    throw new Error("Statistic produced a non-finite value.")
  }
  return {
    value,
    nSamples: selected.length,
    roleAvailable: true
  }
}

function aggregateGroup(
  values: MetricComputedValue[],
  metric: GroupMetricDefinition
): MetricComputedValue {
  const available = values.filter((item) => item.value !== null)
  const nSamples = values.reduce((sum, item) => sum + item.nSamples, 0)
  const roleAvailable = values.some((item) => item.roleAvailable)
  if (available.length === 0) return { value: null, nSamples, roleAvailable }

  const numbers = available.map((item) => item.value!)
  let value: number
  switch (metric.groupAgg) {
    case "avg":
      value = numbers.reduce((sum, item) => sum + item, 0) / numbers.length
      break
    case "max":
      value = Math.max(...numbers)
      break
    case "min":
      value = Math.min(...numbers)
      break
    case "spread":
      value = maximum(numbers) - minimum(numbers)
      break
  }
  return { value, nSamples, roleAvailable }
}

export function runMetricEngine(input: MetricEngineInput): MetricEvaluation[] {
  const sections = new Map(input.sections.map((section) => [section.section, section]))
  const sectionOrder = new Map(input.sections.map((section, index) => [section.section, index]))
  const cache = new Map<string, MetricComputedValue>()
  const active = new Set<string>()

  const compute = (metricId: string, sectionId: string): MetricComputedValue => {
    const key = `${sectionId}\u0000${metricId}`
    const cached = cache.get(key)
    if (cached) return cached
    const metric = input.metrics[metricId]
    if (!metric) throw new Error(`Unknown metric "${metricId}".`)
    const section = sections.get(sectionId)
    if (!section) throw new Error(`Unknown section "${sectionId}" for metric "${metricId}".`)
    if (!metric.sections.includes(sectionId)) {
      throw new Error(`Metric "${metricId}" is not allowed in section "${sectionId}".`)
    }
    if (section.status !== "ACTIVE") {
      return { value: null, nSamples: 0, roleAvailable: true }
    }
    if (active.has(key)) {
      throw new Error(`Circular metric formula detected at "${metricId}" in "${sectionId}".`)
    }

    active.add(key)
    let computed: MetricComputedValue
    try {
      if (metric.kind === "simple" || metric.kind === "group") {
        const sources = resolveMetricSources(metric.source, input.roles)
        if (!sources) {
          computed = { value: null, nSamples: 0, roleAvailable: false }
        } else {
          const sourceValues = sources.map((source) => calculateStatistic(
            input.data.readSeries(source.message, source.instance, source.field) ?? [],
            metric.stat,
            section
          ))
          computed = metric.kind === "simple"
            ? sourceValues[0] ?? { value: null, nSamples: 0, roleAvailable: true }
            : aggregateGroup(sourceValues, metric)
        }
      } else if (metric.kind === "formula") {
        computed = evaluateFormula(metric.expr, (dependency) => compute(dependency, sectionId))
      } else {
        const fn = input.computed?.[metric.fn]
        if (!fn) throw new Error(`Computed metric function "${metric.fn}" is not registered.`)
        computed = fn({
          metric,
          section,
          roles: input.roles,
          data: input.data,
          getMetric: (dependency) => compute(dependency, sectionId),
          markers: input.markers ?? {},
          parameterResults: input.parameterResults ?? [],
          ...(input.plateauThreshold === undefined ? {} : { plateauThreshold: input.plateauThreshold })
        })
      }

      const scaledValue = computed.value === null
        ? null
        : computed.value * (metric.scale ?? 1)
      if (
        !Number.isInteger(computed.nSamples) ||
        computed.nSamples < 0 ||
        (scaledValue !== null && !Number.isFinite(scaledValue))
      ) {
        throw new Error(`Metric "${metricId}" returned an invalid result.`)
      }
      computed = { ...computed, value: scaledValue }
      cache.set(key, computed)
      return computed
    } finally {
      active.delete(key)
    }
  }

  const criterionIndexes = input.criteria.map((criterion, index) => ({ criterion, index }))
  criterionIndexes.sort((left, right) =>
    (sectionOrder.get(left.criterion.section) ?? Number.MAX_SAFE_INTEGER) -
      (sectionOrder.get(right.criterion.section) ?? Number.MAX_SAFE_INTEGER) ||
    left.index - right.index
  )

  return criterionIndexes.map(({ criterion }) => {
    const section = sections.get(criterion.section)
    if (!section) throw new Error(`No phase result exists for section "${criterion.section}".`)

    if (!criterion.enabled || section.status !== "ACTIVE") {
      return evaluateMetric(
        {
          section: criterion.section,
          metric: criterion.metric,
          value: null,
          nSamples: 0
        },
        criterion,
        {
          sectionStatus: section.status,
          roleAvailable: true,
          ...(input.boundary === undefined ? {} : { boundary: input.boundary })
        }
      )
    }

    try {
      const computed = compute(criterion.metric, criterion.section)
      return evaluateMetric(
        {
          section: criterion.section,
          metric: criterion.metric,
          value: computed.value,
          nSamples: computed.nSamples
        },
        criterion,
        {
          sectionStatus: section.status,
          roleAvailable: computed.roleAvailable,
          ...(input.boundary === undefined ? {} : { boundary: input.boundary })
        }
      )
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      return {
        section: criterion.section,
        metric: criterion.metric,
        value: null,
        nSamples: 0,
        status: "ERROR",
        reason: message
      }
    }
  })
}
