import { Ajv } from "ajv"
import sectionsSchema from "./sections.schema.json" with { type: "json" }
import type { SectionsConfiguration } from "../types.js"
import { ConfigValidationError } from "./validate-criteria.js"

const ajv = new Ajv({ allErrors: true, strict: true })
const validateSchema = ajv.compile<SectionsConfiguration>(sectionsSchema)

export function validateSectionsConfiguration(
  input: unknown,
  fileName: string
): asserts input is SectionsConfiguration {
  if (!validateSchema(input)) {
    const error = validateSchema.errors?.[0]
    throw new ConfigValidationError(
      fileName,
      error?.instancePath ?? "/",
      error?.message ?? "configuration is invalid"
    )
  }

  const markerIds = new Set<string>()
  for (const [index, marker] of input.markers.entries()) {
    if (markerIds.has(marker.id)) {
      throw new ConfigValidationError(fileName, `/markers/${index}/id`, `duplicate marker "${marker.id}"`)
    }
    markerIds.add(marker.id)
  }
  const knownMarkerIds = new Set(markerIds)
  for (const marker of input.computedMarkers) {
    if (knownMarkerIds.has(marker)) {
      throw new ConfigValidationError(
        fileName,
        "/computedMarkers",
        `computed marker "${marker}" is also defined as a log marker`
      )
    }
    knownMarkerIds.add(marker)
  }

  for (const [index, marker] of input.markers.entries()) {
    for (const dependency of [marker.after, marker.before]) {
      if (dependency && !markerIds.has(dependency)) {
        throw new ConfigValidationError(
          fileName,
          `/markers/${index}`,
          `unknown marker dependency "${dependency}"`
        )
      }
    }
  }

  const sectionIds = new Set<string>()
  const orders = new Set<number>()
  const sectionOrder = new Map(input.sections.map((section) => [section.id, section.order]))
  for (const [index, section] of input.sections.entries()) {
    if (sectionIds.has(section.id)) {
      throw new ConfigValidationError(fileName, `/sections/${index}/id`, `duplicate section "${section.id}"`)
    }
    if (orders.has(section.order)) {
      throw new ConfigValidationError(fileName, `/sections/${index}/order`, `duplicate section order ${section.order}`)
    }
    sectionIds.add(section.id)
    orders.add(section.order)

    if (section.type === "markers" && (!section.start || !section.end)) {
      throw new ConfigValidationError(
        fileName,
        `/sections/${index}`,
        "marker-based sections require start and end boundaries"
      )
    }
    if (section.type === "algorithm" && !section.algorithm) {
      throw new ConfigValidationError(fileName, `/sections/${index}/algorithm`, "is required for algorithm sections")
    }
  }

  for (const [index, section] of input.sections.entries()) {
    const markerRefs = [
      ...(section.start?.markers ?? []),
      ...(section.end?.markers ?? []),
      ...(section.condition ? [section.condition.markerExists] : [])
    ]
    for (const marker of markerRefs) {
      if (!knownMarkerIds.has(marker)) {
        throw new ConfigValidationError(
          fileName,
          `/sections/${index}`,
          `unknown marker "${marker}"`
        )
      }
    }
    if (section.sourceSection) {
      const sourceOrder = sectionOrder.get(section.sourceSection)
      if (sourceOrder === undefined) {
        throw new ConfigValidationError(
          fileName,
          `/sections/${index}/sourceSection`,
          `unknown section "${section.sourceSection}"`
        )
      }
      if (sourceOrder >= section.order) {
        throw new ConfigValidationError(
          fileName,
          `/sections/${index}/sourceSection`,
          `source section "${section.sourceSection}" must have a lower order`
        )
      }
    }
  }
}
