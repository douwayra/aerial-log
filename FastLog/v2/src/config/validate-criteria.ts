import { Ajv } from "ajv"
import criterionSchema from "./criterion.schema.json" with { type: "json" }
import type { Criterion, MetricCatalog } from "../types.js"

const ajv = new Ajv({ allErrors: true, strict: true })
const validateCriterion = ajv.compile<Criterion>(criterionSchema)

export class ConfigValidationError extends Error {
  constructor(
    readonly fileName: string,
    readonly path: string,
    message: string
  ) {
    super(`${fileName}${path}: ${message}`)
    this.name = "ConfigValidationError"
  }
}

export function validateCriteria(
  input: unknown,
  catalog: MetricCatalog,
  knownSections: ReadonlySet<string>,
  fileName: string
): asserts input is Criterion[] {
  if (!Array.isArray(input)) {
    throw new ConfigValidationError(fileName, "/criteria", "must be an array")
  }

  const seen = new Set<string>()
  for (const [index, item] of input.entries()) {
    const path = `/criteria/${index}`
    if (!validateCriterion(item)) {
      const error = validateCriterion.errors?.[0]
      throw new ConfigValidationError(
        fileName,
        `${path}${error?.instancePath ?? ""}`,
        error?.message ?? "is invalid"
      )
    }

    if (item.min !== null && item.max !== null && item.min >= item.max) {
      throw new ConfigValidationError(fileName, path, "min must be less than max")
    }

    const key = `${item.section}\u0000${item.metric}`
    if (seen.has(key)) {
      throw new ConfigValidationError(
        fileName,
        path,
        `duplicate criterion for section "${item.section}" and metric "${item.metric}"`
      )
    }
    seen.add(key)

    if (!knownSections.has(item.section)) {
      throw new ConfigValidationError(
        fileName,
        `${path}/section`,
        `unknown section "${item.section}"`
      )
    }

    const metric = Object.hasOwn(catalog, item.metric) ? catalog[item.metric] : undefined
    if (!metric) {
      throw new ConfigValidationError(
        fileName,
        `${path}/metric`,
        `unknown metric "${item.metric}"`
      )
    }
    if (!metric.sections.includes(item.section)) {
      throw new ConfigValidationError(
        fileName,
        path,
        `metric "${item.metric}" is not allowed in section "${item.section}"`
      )
    }
  }
}
