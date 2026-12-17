import { Ajv } from "ajv"
import metricsSchema from "./metrics.schema.json" with { type: "json" }
import { getFormulaDependencies } from "../metrics/formula.js"
import type { ExecutableMetricDefinition, MetricsConfiguration } from "../types.js"
import { ConfigValidationError } from "./validate-criteria.js"

const ajv = new Ajv({ allErrors: true, strict: true })
const validateSchema = ajv.compile<MetricsConfiguration>(metricsSchema)

export function validateMetricsConfiguration(
  input: unknown,
  knownSections: ReadonlySet<string>,
  fileName: string
): asserts input is MetricsConfiguration {
  if (!validateSchema(input)) {
    const error = validateSchema.errors?.[0]
    throw new ConfigValidationError(
      fileName,
      error?.instancePath ?? "/",
      error?.message ?? "metric catalog is invalid"
    )
  }

  const metrics = new Map<string, ExecutableMetricDefinition>()
  for (const [index, metric] of input.metrics.entries()) {
    if (metrics.has(metric.id)) {
      throw new ConfigValidationError(
        fileName,
        `/metrics/${index}/id`,
        `duplicate metric "${metric.id}"`
      )
    }
    metrics.set(metric.id, metric)
    for (const [sectionIndex, section] of metric.sections.entries()) {
      if (!knownSections.has(section)) {
        throw new ConfigValidationError(
          fileName,
          `/metrics/${index}/sections/${sectionIndex}`,
          `unknown section "${section}"`
        )
      }
    }
  }

  const dependencies = new Map<string, string[]>()
  for (const [index, metric] of input.metrics.entries()) {
    if (metric.kind !== "formula") continue
    let metricDependencies: string[]
    try {
      metricDependencies = getFormulaDependencies(metric.expr)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      throw new ConfigValidationError(fileName, `/metrics/${index}/expr`, message)
    }
    dependencies.set(metric.id, metricDependencies)

    for (const dependencyId of metricDependencies) {
      const dependency = metrics.get(dependencyId)
      if (!dependency) {
        throw new ConfigValidationError(
          fileName,
          `/metrics/${index}/expr`,
          `unknown metric reference "${dependencyId}"`
        )
      }
      for (const section of metric.sections) {
        if (!dependency.sections.includes(section)) {
          throw new ConfigValidationError(
            fileName,
            `/metrics/${index}/expr`,
            `metric "${dependencyId}" is not available in section "${section}"`
          )
        }
      }
    }
  }

  const complete = new Set<string>()
  const visiting = new Set<string>()
  const visit = (metricId: string, section: string): void => {
    const key = `${section}\u0000${metricId}`
    if (complete.has(key)) return
    if (visiting.has(key)) {
      throw new ConfigValidationError(
        fileName,
        "/metrics",
        `circular formula dependency for metric "${metricId}" in section "${section}"`
      )
    }
    visiting.add(key)
    for (const dependencyId of dependencies.get(metricId) ?? []) {
      visit(dependencyId, section)
    }
    visiting.delete(key)
    complete.add(key)
  }

  for (const metric of input.metrics) {
    if (metric.kind !== "formula") continue
    for (const section of metric.sections) visit(metric.id, section)
  }
}
