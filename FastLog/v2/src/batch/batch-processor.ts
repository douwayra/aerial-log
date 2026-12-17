import { serializeAm } from "../export/results.js"
import type { DataflashAnalysisResult } from "../worker/dataflash-analysis.js"
import type {
  DroneProfile,
  ExecutableMetricDefinition,
  MetricsConfiguration,
  SectionsConfiguration
} from "../types.js"
import { extractFileDateMs } from "./flight-authorization.js"

export interface BatchBinEntry {
  relativePath: string
  fileName: string
  lastModified?: number
  hasPrf: boolean
  hasAm: boolean
  readBytes(): Promise<ArrayBuffer>
  readPrfText(): Promise<string>
  writeAm(content: string): Promise<void>
}

export interface BatchAnalysisRunner {
  analyzeBin(
    fileName: string,
    bytes: ArrayBuffer,
    profile: DroneProfile,
    sections: SectionsConfiguration,
    metrics: MetricsConfiguration
  ): Promise<DataflashAnalysisResult>
}

export interface BatchProcessOptions {
  profile: DroneProfile
  sections: SectionsConfiguration
  metrics: MetricsConfiguration
  fastlogVersion: string
  sinceDate?: string
  skipExistingAm?: boolean
  onProgress?: (progress: { current: number; total: number; fileName: string }) => void
}

export interface BatchItemOutcome {
  relativePath: string
  status: "PROCESSED" | "SKIPPED_NO_PRF" | "SKIPPED_EXISTING_AM" | "SKIPPED_DATE" | "ERROR"
  amPath?: string
  alertCount?: number
  warnCount?: number
  error?: string
}

export interface BatchProcessReport {
  totalFound: number
  processed: number
  skippedNoPrf: number
  skippedExistingAm: number
  skippedByDate: number
  errors: number
  durationMs: number
  items: BatchItemOutcome[]
  generatedAmFiles: Array<{ relativePath: string; content: string }>
}

function toAmRelativePath(binRelativePath: string): string {
  return binRelativePath.replace(/\.bin$/i, ".am")
}

export async function processBatchEntries(
  entries: readonly BatchBinEntry[],
  runner: BatchAnalysisRunner,
  options: BatchProcessOptions
): Promise<BatchProcessReport> {
  const startedAt = Date.now()
  const sinceMs = options.sinceDate ? Date.parse(`${options.sinceDate}T00:00:00`) : Number.NaN
  const metricCatalog: Record<string, ExecutableMetricDefinition> = Object.fromEntries(
    options.metrics.metrics.map((metric) => [metric.id, metric])
  )

  const items: BatchItemOutcome[] = []
  const generatedAmFiles: Array<{ relativePath: string; content: string }> = []
  let processed = 0
  let skippedNoPrf = 0
  let skippedExistingAm = 0
  let skippedByDate = 0
  let errors = 0

  for (let index = 0; index < entries.length; index += 1) {
    const entry = entries[index]!
    options.onProgress?.({ current: index + 1, total: entries.length, fileName: entry.fileName })

    if (Number.isFinite(sinceMs)) {
      const dateMs = extractFileDateMs(entry.fileName, entry.lastModified)
      if (dateMs !== null && dateMs < sinceMs) {
        skippedByDate += 1
        items.push({ relativePath: entry.relativePath, status: "SKIPPED_DATE" })
        continue
      }
    }

    if (!entry.hasPrf) {
      skippedNoPrf += 1
      items.push({ relativePath: entry.relativePath, status: "SKIPPED_NO_PRF" })
      continue
    }

    if (options.skipExistingAm && entry.hasAm) {
      skippedExistingAm += 1
      items.push({ relativePath: entry.relativePath, status: "SKIPPED_EXISTING_AM" })
      continue
    }

    try {
      const [bytes, prfText] = await Promise.all([entry.readBytes(), entry.readPrfText()])
      const result = await runner.analyzeBin(
        entry.fileName,
        bytes,
        options.profile,
        options.sections,
        options.metrics
      )
      const timeReader = Object.fromEntries(
        Object.entries(result.phases.markers).map(([id, marker]) => [id, marker.time])
      )
      const amText = serializeAm({
        metadata: {
          fastlogVersion: options.fastlogVersion,
          profileId: options.profile.id,
          profileVersion: options.profile.version
        },
        metrics: metricCatalog,
        criteria: options.profile.criteria,
        sections: options.sections.sections,
        windows: result.phases.sections,
        results: result.metrics,
        timeReader,
        prfText,
        parameterResults: result.parameters
      })
      const amPath = toAmRelativePath(entry.relativePath)
      await entry.writeAm(amText)
      generatedAmFiles.push({ relativePath: amPath, content: amText })
      processed += 1
      items.push({
        relativePath: entry.relativePath,
        status: "PROCESSED",
        amPath,
        alertCount: result.metrics.filter((m) => m.status === "ALERT").length,
        warnCount: result.metrics.filter((m) => m.status === "WARN").length
      })
    } catch (error) {
      errors += 1
      items.push({
        relativePath: entry.relativePath,
        status: "ERROR",
        error: error instanceof Error ? error.message : String(error)
      })
    }
  }

  return {
    totalFound: entries.length,
    processed,
    skippedNoPrf,
    skippedExistingAm,
    skippedByDate,
    errors,
    durationMs: Date.now() - startedAt,
    items,
    generatedAmFiles
  }
}
