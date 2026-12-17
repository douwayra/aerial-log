import type {
  DetectedMarker,
  FlightMode,
  LogMessage,
  MarkerDefinition,
  MarkerOverride,
  PhaseDetectionOptions,
  PhaseDetectionResult,
  SectionDefinition,
  SectionWindow
} from "../types.js"

interface ResolvedBoundary {
  time: number | null
  missingMarkers: string[]
}

function markerSettings(
  definition: MarkerDefinition,
  overrides: Record<string, MarkerOverride>
): MarkerDefinition {
  const override = overrides[definition.id]
  const text = override?.text ?? definition.text
  if (!text.trim()) {
    throw new Error(`Marker "${definition.id}" must have non-empty search text.`)
  }
  return {
    ...definition,
    text,
    occurrence: override?.occurrence ?? definition.occurrence
  }
}

function matchingIndexes(messages: LogMessage[], text: string): number[] {
  const indexes: number[] = []
  for (let index = 0; index < messages.length; index += 1) {
    if (messages[index]!.text.includes(text)) indexes.push(index)
  }
  return indexes
}

function selectedIndexes(indexes: number[], occurrence: MarkerDefinition["occurrence"]): number[] {
  if (occurrence === "all") return indexes
  if (indexes.length === 0) return []
  return [occurrence === "first" ? indexes[0]! : indexes[indexes.length - 1]!]
}

function validateMessages(messages: LogMessage[]): void {
  let previousTime = Number.NEGATIVE_INFINITY
  for (const [index, message] of messages.entries()) {
    if (!Number.isFinite(message.time)) {
      throw new Error(`Log message ${index} has an invalid timestamp.`)
    }
    if (message.time < previousTime) {
      throw new Error(`Log message timestamps are out of order at index ${index}.`)
    }
    if (typeof message.text !== "string") {
      throw new Error(`Log message ${index} has invalid text.`)
    }
    previousTime = message.time
  }
}

function resolveMarkers(
  messages: LogMessage[],
  definitions: MarkerDefinition[],
  overrides: Record<string, MarkerOverride>
): Map<string, DetectedMarker> {
  const byId = new Map<string, MarkerDefinition>()
  for (const definition of definitions) {
    if (!definition.id || byId.has(definition.id)) {
      throw new Error(`Marker identifiers must be non-empty and unique: "${definition.id}".`)
    }
    byId.set(definition.id, markerSettings(definition, overrides))
  }

  const detected = new Map<string, DetectedMarker>()
  for (const definition of byId.values()) {
    const allIndexes = matchingIndexes(messages, definition.text)
    let lowerBound = -1
    let upperBound = messages.length

    if (definition.after) {
      const previous = detected.get(definition.after)
      if (!previous || previous.messageIndex === null) {
        detected.set(definition.id, {
          id: definition.id,
          time: null,
          times: [],
          messageIndex: null
        })
        continue
      }
      lowerBound = previous.messageIndex
    }

    if (definition.before) {
      const target = byId.get(definition.before)
      if (!target) {
        throw new Error(`Marker "${definition.id}" refers to unknown marker "${definition.before}".`)
      }
      const targetMatches = selectedIndexes(
        matchingIndexes(messages, target.text),
        target.occurrence
      )
      if (targetMatches.length > 0) {
        upperBound = targetMatches[0]!
      }
    }

    const eligible = allIndexes.filter((index) => index > lowerBound && index < upperBound)
    const selected = selectedIndexes(eligible, definition.occurrence)
    const dependencyIndex = selected.length === 0 ? null : selected[selected.length - 1]!
    const times = selected.map((index) => messages[index]!.time)
    detected.set(definition.id, {
      id: definition.id,
      time: times[0] ?? null,
      times,
      messageIndex: dependencyIndex
    })
  }

  return detected
}

function messageIndexAtOrAfter(messages: LogMessage[], time: number): number {
  let low = 0
  let high = messages.length
  while (low < high) {
    const middle = Math.floor((low + high) / 2)
    if (messages[middle]!.time < time) low = middle + 1
    else high = middle
  }
  return low
}

function resolveBoundary(
  boundary: NonNullable<SectionDefinition["start"]>,
  markers: Map<string, DetectedMarker>
): ResolvedBoundary {
  if (boundary.markers.length === 0) {
    throw new Error("Section marker boundaries must reference at least one marker.")
  }

  const values = boundary.markers.map((id) => ({
    id,
    time: markers.get(id)?.time ?? null
  }))

  if (boundary.strategy === "first-available") {
    const first = values.find((item) => item.time !== null)
    return {
      time: first ? first.time! + (boundary.offset_s ?? 0) : null,
      missingMarkers: first ? [] : boundary.markers
    }
  }

  const missingMarkers = values.filter((item) => item.time === null).map((item) => item.id)
  if (missingMarkers.length > 0) return { time: null, missingMarkers }

  const times = values.map((item) => item.time!)
  const time = boundary.strategy === "max" ? Math.max(...times) : Math.min(...times)
  return { time: time + (boundary.offset_s ?? 0), missingMarkers: [] }
}

function makeWindow(
  section: string,
  status: SectionWindow["status"],
  start: number | null,
  end: number | null,
  missingMarkers: string[] = [],
  reason?: string
): SectionWindow {
  return {
    section,
    start,
    end,
    status,
    missingMarkers,
    ...(reason === undefined ? {} : { reason })
  }
}

export function detectPhases(
  messages: LogMessage[],
  markerDefinitions: MarkerDefinition[],
  sectionDefinitions: SectionDefinition[],
  options: PhaseDetectionOptions
): PhaseDetectionResult {
  validateMessages(messages)

  const rawMarkers = resolveMarkers(
    messages,
    markerDefinitions,
    options.markerOverrides ?? {}
  )

  for (const [id, time] of Object.entries(options.computedMarkers ?? {})) {
    if (!Number.isFinite(time)) {
      throw new Error(`Computed marker "${id}" has an invalid timestamp.`)
    }
    if (rawMarkers.get(id)?.time !== null && rawMarkers.has(id)) {
      throw new Error(`Computed marker "${id}" conflicts with a log marker.`)
    }
    rawMarkers.set(id, {
      id,
      time,
      times: [time],
      messageIndex: messageIndexAtOrAfter(messages, time)
    })
  }

  const transitionStart = rawMarkers.get("transition_start")?.time ?? null
  const flightMode: FlightMode = transitionStart === null ? "vertical-only" : "transition"
  const sections = new Map<string, SectionWindow>()

  const orderedDefinitions = [...sectionDefinitions].sort((left, right) => left.order - right.order)
  for (const definition of orderedDefinitions) {
    if (!definition.id || sections.has(definition.id)) {
      throw new Error(`Section identifiers must be non-empty and unique: "${definition.id}".`)
    }
    if (!options.enabledSections.has(definition.id)) {
      sections.set(definition.id, makeWindow(
        definition.id,
        "DISABLED",
        null,
        null,
        [],
        "section-disabled"
      ))
      continue
    }
    if (definition.flightMode && definition.flightMode !== flightMode) {
      sections.set(definition.id, makeWindow(
        definition.id,
        "DISABLED",
        null,
        null,
        [],
        "flight-mode-mismatch"
      ))
      continue
    }
    const conditionMarker = definition.condition
      ? rawMarkers.get(definition.condition.markerExists)
      : undefined
    if (definition.condition && (!conditionMarker || conditionMarker.time === null)) {
      sections.set(definition.id, makeWindow(
        definition.id,
        "DISABLED",
        null,
        null,
        [],
        "condition-not-met"
      ))
      continue
    }

    if (definition.type === "params") {
      sections.set(definition.id, makeWindow(definition.id, "ACTIVE", null, null))
      continue
    }

    if (definition.type === "algorithm") {
      if (!definition.sourceSection) {
        sections.set(definition.id, makeWindow(definition.id, "ACTIVE", null, null))
        continue
      }
      const source = sections.get(definition.sourceSection)
      if (!source) {
        throw new Error(
          `Section "${definition.id}" references a section that must be defined first: "${definition.sourceSection}".`
        )
      }
      sections.set(definition.id, makeWindow(
        definition.id,
        source.status,
        source.start,
        source.end,
        [...source.missingMarkers],
        source.reason
      ))
      continue
    }

    if (!definition.start || !definition.end) {
      throw new Error(`Marker-based section "${definition.id}" requires start and end boundaries.`)
    }

    const start = resolveBoundary(definition.start, rawMarkers)
    const end = resolveBoundary(definition.end, rawMarkers)
    const missingMarkers = [...new Set([...start.missingMarkers, ...end.missingMarkers])]
    if (missingMarkers.length > 0) {
      sections.set(definition.id, makeWindow(
        definition.id,
        "MISSING_PHASE",
        start.time,
        end.time,
        missingMarkers,
        "marker-missing"
      ))
    } else if (start.time === null || end.time === null || start.time >= end.time) {
      sections.set(definition.id, makeWindow(
        definition.id,
        "MISSING_PHASE",
        start.time,
        end.time,
        [],
        "invalid-window"
      ))
    } else {
      sections.set(definition.id, makeWindow(
        definition.id,
        "ACTIVE",
        start.time,
        end.time
      ))
    }
  }

  const orderedSections = orderedDefinitions.map((definition) => sections.get(definition.id)!)
  const missingMarkers = [...new Set(
    orderedSections.flatMap((section) => section.missingMarkers)
  )]
  return {
    flightMode,
    markers: Object.fromEntries(rawMarkers),
    sections: orderedSections,
    missingMarkers
  }
}
