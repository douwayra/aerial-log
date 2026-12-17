import { formatCriterionThreshold } from "../config/threshold-format.js"
import type { Criterion, ExecutableMetricDefinition, SectionDefinition } from "../types.js"

export interface AmFileInput {
  fileName: string
  lastModified?: number
  content: string
}

export interface AuthorizationAlertLine {
  key: string
  value: string
  severity: "ALERT" | "WARN"
  thresholdText: string
}

export interface AuthorizationFlightEntry {
  fileName: string
  title: string
  droneId: string
  top: string
  destination: string
  flightTime: string
  profileId: string
  profileVersion: string
  alerts: AuthorizationAlertLine[]
  warnings: AuthorizationAlertLine[]
}

export interface FlightAuthorizationReport {
  generatedAt: string
  top: string
  flights: AuthorizationFlightEntry[]
}

export interface AuthorizationOperatorDetails {
  drones?: string
  pilotName?: string
  pilotContact?: string
  uploadedLogs?: string
  videosReviewed?: string
  estimatedTakeoffTime?: string
}

export function extractFileDateMs(fileName: string, lastModified?: number): number | null {
  const baseName = fileName.split(/[\\/]/).pop() ?? fileName
  const match = /^(\d{4}-\d{2}-\d{2})(?:[ T_](\d{2})[-:](\d{2})[-:](\d{2}))?/.exec(baseName)
  if (match) {
    const [, datePart, hh = "00", mm = "00", ss = "00"] = match
    const parsed = Date.parse(`${datePart}T${hh}:${mm}:${ss}`)
    if (Number.isFinite(parsed)) return parsed
  }
  return typeof lastModified === "number" && Number.isFinite(lastModified) ? lastModified : null
}

function buildThresholdLookup(
  criteria: Criterion[],
  metrics: Record<string, ExecutableMetricDefinition>,
  sections: SectionDefinition[]
): Map<string, string> {
  const map = new Map<string, string>()
  const sectionById = new Map(sections.map((section) => [section.id, section]))
  for (const criterion of criteria) {
    const section = sectionById.get(criterion.section)
    const metric = metrics[criterion.metric]
    if (!section || !metric) continue
    const key = `${section.amPrefix}${metric.amKey ?? metric.id}`
    map.set(key, formatCriterionThreshold(criterion, metric.unit ?? ""))
  }
  return map
}

export function parseAmForAuthorization(
  file: AmFileInput,
  thresholdLookup: ReadonlyMap<string, string> = new Map()
): AuthorizationFlightEntry {
  const lines = file.content.split(/\r?\n/)
  let droneId = ""
  let top = ""
  let destination = ""
  let flightTime = ""
  let profileId = ""
  let profileVersion = ""
  const alerts: AuthorizationAlertLine[] = []
  const warnings: AuthorizationAlertLine[] = []

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!.trim()
    if (!line) continue
    const colon = line.indexOf(":")
    if (colon < 0) continue
    const key = line.slice(0, colon).trim()
    const value = line.slice(colon + 1).trim()

    if (/^drone\s*id$/i.test(key)) droneId = value
    else if (/^top$/i.test(key)) top = value
    else if (/^destination$/i.test(key)) destination = value
    else if (/^flight\s*time$/i.test(key)) flightTime = value
    else if (key === "profile_id") profileId = value
    else if (key === "profile_version") profileVersion = value
    else if (key.endsWith("_a") && (value === "ALERT" || value === "WARN")) {
      const metricKey = key.slice(0, -2)
      const prevLine = index > 0 ? lines[index - 1]!.trim() : ""
      const prevColon = prevLine.indexOf(":")
      const metricVal = prevColon >= 0 && prevLine.slice(0, prevColon).trim() === metricKey
        ? prevLine.slice(prevColon + 1).trim()
        : ""
      const entry: AuthorizationAlertLine = {
        key: metricKey,
        value: metricVal,
        severity: value,
        thresholdText: thresholdLookup.get(metricKey) ?? ""
      }
      if (value === "ALERT") alerts.push(entry)
      else warnings.push(entry)
    }
  }

  const baseTitle = (file.fileName.split(/[\\/]/).pop() ?? file.fileName).replace(/\.am$/i, "")
  return {
    fileName: file.fileName,
    title: droneId ? `${baseTitle} (${droneId})` : baseTitle,
    droneId,
    top,
    destination,
    flightTime,
    profileId,
    profileVersion,
    alerts,
    warnings
  }
}

export function buildFlightAuthorizationReport(
  files: AmFileInput[],
  options: {
    sinceDate?: string
    criteria?: Criterion[]
    metrics?: Record<string, ExecutableMetricDefinition>
    sections?: SectionDefinition[]
    generatedAt?: string
  } = {}
): FlightAuthorizationReport {
  const sinceMs = options.sinceDate ? Date.parse(`${options.sinceDate}T00:00:00`) : Number.NaN
  const filtered = Number.isFinite(sinceMs)
    ? files.filter((file) => {
        const dateMs = extractFileDateMs(file.fileName, file.lastModified)
        return dateMs === null || dateMs >= sinceMs
      })
    : [...files]

  filtered.sort((left, right) => {
    const a = extractFileDateMs(left.fileName, left.lastModified) ?? 0
    const b = extractFileDateMs(right.fileName, right.lastModified) ?? 0
    return b - a
  })

  const thresholdLookup = options.criteria && options.metrics && options.sections
    ? buildThresholdLookup(options.criteria, options.metrics, options.sections)
    : new Map<string, string>()

  const flights = filtered.map((file) => parseAmForAuthorization(file, thresholdLookup))
  const top = flights.find((flight) => flight.top)?.top ?? ""
  return {
    generatedAt: options.generatedAt ?? new Date().toLocaleString("fr-FR", {
      dateStyle: "short",
      timeStyle: "short"
    }),
    top,
    flights
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

export function renderFlightAuthorizationHtml(
  report: FlightAuthorizationReport,
  details: AuthorizationOperatorDetails = {}
): string {
  const flightBlocks = report.flights.map((flight) => {
    const metaLines: string[] = []
    if (flight.droneId) metaLines.push(`Drone ID : ${flight.droneId}`)
    if (flight.destination) metaLines.push(`Destination : ${flight.destination}`)
    if (flight.flightTime) metaLines.push(`Flight Time : ${flight.flightTime}`)
    if (flight.profileId) {
      metaLines.push(`Profil : ${flight.profileId}${flight.profileVersion ? ` v${flight.profileVersion}` : ""}`)
    }
    const alertLines = flight.alerts.map((alert) =>
      `${alert.key}${alert.thresholdText ? ` (${alert.thresholdText})` : ""} : ${alert.value} [ALERT]`
    )
    const warnLines = flight.warnings.map((warn) =>
      `${warn.key}${warn.thresholdText ? ` (${warn.thresholdText})` : ""} : ${warn.value} [WARN]`
    )
    const body = [...metaLines, ...alertLines, ...warnLines].join("\n") || "Aucune alerte."
    return `<section class="flight-card">
      <h3>${escapeHtml(flight.title)}</h3>
      <pre>${escapeHtml(body)}</pre>
    </section>`
  }).join("\n")

  return `<!doctype html>
<html lang="fr">
<head>
  <meta charset="utf-8">
  <title>Demande d'autorisation de décollage</title>
  <style>
    body { font-family: "Segoe UI", Arial, sans-serif; color: #17212b; padding: 28px; max-width: 960px; margin: 0 auto; }
    h1 { font-size: 20px; border-bottom: 2px solid #147d78; padding-bottom: 8px; }
    h2 { font-size: 15px; margin-top: 24px; border-bottom: 1px solid #dce5e8; padding-bottom: 4px; }
    .meta-grid { display: grid; grid-template-columns: 220px 1fr; gap: 8px 14px; font-size: 13px; margin: 12px 0; }
    .flight-card { border: 1px solid #dce5e8; border-radius: 8px; padding: 12px 16px; margin-top: 14px; }
    .flight-card h3 { margin: 0 0 8px; font-size: 14px; color: #147d78; }
    pre { margin: 0; background: #f3f6f7; padding: 10px 12px; border-radius: 6px; font-size: 12px; white-space: pre-wrap; }
    @media print { body { padding: 10px; } }
  </style>
</head>
<body>
  <h1>DEMANDE D’AUTORISATION DE DÉCOLLAGE</h1>
  <div class="meta-grid">
    <strong>DESTINATAIRE :</strong><span>RDOA</span>
    <strong>DE :</strong><span>AERIAL LOG / FastLog v2</span>
    <strong>DATE / HEURE :</strong><span>${escapeHtml(report.generatedAt)}</span>
    <strong>LIEU DE DÉCOLLAGE (TOP) :</strong><span>${escapeHtml(report.top || "—")}</span>
    <strong>DRONES :</strong><span>${escapeHtml(details.drones || report.flights.map((f) => f.droneId).filter(Boolean).join(", ") || "—")}</span>
    <strong>NOM DU PILOTE :</strong><span>${escapeHtml(details.pilotName || "—")}</span>
    <strong>COORDONNÉES PILOTE :</strong><span>${escapeHtml(details.pilotContact || "—")}</span>
    <strong>LOG ET PRF UPLOADÉS :</strong><span>${escapeHtml(details.uploadedLogs || "—")}</span>
    <strong>VIDÉOS VISIONNÉES :</strong><span>${escapeHtml(details.videosReviewed || "—")}</span>
    <strong>HEURE DÉCOLLAGE ESTIMÉE :</strong><span>${escapeHtml(details.estimatedTakeoffTime || "—")}</span>
  </div>
  <h2>SYNTHÈSE DES VOLS ANALYSÉS (${report.flights.length})</h2>
  ${flightBlocks}
</body>
</html>\n`
}
