import type {
  BoundaryMode,
  Criterion,
  MetricEvaluation,
  MetricEvaluationContext,
  MetricStatus,
  MetricValue
} from "./types.js"

function result(
  metricValue: MetricValue,
  status: MetricStatus,
  reason?: string
): MetricEvaluation {
  return {
    section: metricValue.section,
    metric: metricValue.metric,
    value: metricValue.value,
    nSamples: metricValue.nSamples,
    status,
    ...(reason === undefined ? {} : { reason })
  }
}

function isWithinBounds(
  value: number,
  criterion: Criterion,
  boundary: BoundaryMode
): boolean {
  const aboveMin = criterion.min === null ||
    (boundary === "strict" ? value > criterion.min : value >= criterion.min)
  const belowMax = criterion.max === null ||
    (boundary === "strict" ? value < criterion.max : value <= criterion.max)
  return aboveMin && belowMax
}

export function evaluateMetric(
  metricValue: MetricValue,
  criterion: Criterion | undefined,
  context: MetricEvaluationContext
): MetricEvaluation {
  if (!Number.isInteger(metricValue.nSamples) || metricValue.nSamples < 0) {
    return result(metricValue, "ERROR", "invalid-sample-count")
  }

  if (metricValue.value !== null && !Number.isFinite(metricValue.value)) {
    return result(metricValue, "ERROR", "invalid-value")
  }

  if (context.sectionStatus === "MISSING_PHASE") {
    return result(metricValue, "NA", "phase-missing")
  }
  if (context.sectionStatus === "DISABLED") {
    return result(metricValue, "DISABLED", "section-disabled")
  }
  if (!criterion || !criterion.enabled) {
    return result(metricValue, "DISABLED", "criterion-disabled")
  }
  if (criterion.section !== metricValue.section || criterion.metric !== metricValue.metric) {
    return result(metricValue, "ERROR", "criterion-target-mismatch")
  }
  if (!context.roleAvailable) {
    return result(metricValue, "NA", "role-unavailable")
  }
  if (metricValue.nSamples === 0 || metricValue.value === null) {
    return result(metricValue, "NA", "no-samples")
  }
  if (criterion.min !== null && criterion.max !== null && criterion.min >= criterion.max) {
    return result(metricValue, "ERROR", "invalid-criterion-bounds")
  }

  const boundary = context.boundary ?? "strict"
  return result(
    metricValue,
    isWithinBounds(metricValue.value, criterion, boundary) ? "OK" : criterion.severity
  )
}
