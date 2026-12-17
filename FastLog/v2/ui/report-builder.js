import { formatCriterionThreshold } from "../dist/config/threshold-format.js"
import { formatNumber, referenceText, statusLabel } from "./state.js"

const MAX_PDF_ROWS = 95

function formatPdfDuration(seconds) {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return "n/a"
  const total = Math.round(seconds)
  const mins = Math.floor(total / 60)
  const secs = total % 60
  return mins > 0 ? `${mins} min ${String(secs).padStart(2, "0")} s` : `${secs} s`
}

function formatMetricCell(metricDef, value) {
  if (value === null || value === undefined || !Number.isFinite(value)) return "n/a"
  const decimals = metricDef?.decimals ?? 2
  const unit = metricDef?.unit ? ` ${metricDef.unit}` : ""
  return `${formatNumber(value, decimals)}${unit}`
}

function buildComparisonSections(comparison) {
  const { flightA, flightB, summary } = comparison
  const sections = []

  const totalParamDiff = summary.paramsChanged + summary.paramsAddedInB + summary.paramsRemovedInB
  sections.push({
    title: "Comparatif Vol A vs Vol B — Synthèse",
    text: `Vol A (référence) : ${flightA.fileName} (${flightA.profileName} v${flightA.profileVersion})\n` +
      `Vol B (comparé) : ${flightB.fileName} (${flightB.profileName} v${flightB.profileVersion})`,
    tables: [{
      title: "Indicateurs comparatifs",
      headers: ["Indicateur", "Valeur"],
      rows: [
        ["Durée (A -> B)", `${formatPdfDuration(summary.durationA)} -> ${formatPdfDuration(summary.durationB)}`],
        ["Score santé (A -> B)", `${summary.scoreA ?? "n/a"} % -> ${summary.scoreB ?? "n/a"} %`],
        ["Alertes ALERT (A -> B)", `${summary.alertA} -> ${summary.alertB} (WARN : ${summary.warnA} -> ${summary.warnB})`],
        ["Tendances métriques", `${summary.regressions} régression(s), ${summary.improvements} amélioration(s), ${summary.metricsChanged} modifiée(s)`],
        ["Paramètres PARM modifiés", `${totalParamDiff} écart(s) (${summary.paramsChanged} modifiés, +${summary.paramsAddedInB} / -${summary.paramsRemovedInB})`]
      ]
    }]
  })

  const changedMetrics = comparison.metrics.filter((row) => row.trend !== "SAME")
  const metricSlice = changedMetrics.slice(0, MAX_PDF_ROWS)
  if (metricSlice.length > 0) {
    const omitted = changedMetrics.length - metricSlice.length
    sections.push({
      title: "Métriques en évolution (B - A)",
      text: omitted > 0 ? `${omitted} métrique(s) supplémentaire(s) omise(s) pour limiter la taille du PDF.` : "",
      tables: [{
        title: "Écarts détectés",
        headers: ["Section", "Métrique", "Vol A", "Vol B", "Delta", "Évolution"],
        rows: metricSlice.map((row) => [
          row.sectionLabel,
          row.label,
          `${formatMetricCell(row, row.valueA)} (${statusLabel(row.statusA ?? "NA")})`,
          `${formatMetricCell(row, row.valueB)} (${statusLabel(row.statusB ?? "NA")})`,
          row.delta === null ? "n/a" : `${row.delta > 0 ? "+" : ""}${formatNumber(row.delta, row.decimals)}${row.unit ? ` ${row.unit}` : ""}`,
          row.trend === "REGRESSION"
            ? "RÉGRESSION"
            : row.trend === "IMPROVED"
              ? "AMÉLIORATION"
              : "MODIFIÉ"
        ])
      }]
    })
  }

  const diffParams = comparison.parameters.filter((row) => !row.excluded && row.status !== "SAME")
  const paramSlice = diffParams.slice(0, MAX_PDF_ROWS)
  if (paramSlice.length > 0) {
    const omitted = diffParams.length - paramSlice.length
    sections.push({
      title: "Paramètres ArduPilot modifiés (PARM)",
      text: omitted > 0 ? `${omitted} paramètre(s) supplémentaire(s) omis.` : "",
      tables: [{
        title: "Différences Vol A vs Vol B",
        headers: ["Paramètre", "Vol A", "Vol B", "Delta", "Statut"],
        rows: paramSlice.map((row) => [
          row.name,
          row.valueA === null ? "n/a" : String(row.valueA),
          row.valueB === null ? "n/a" : String(row.valueB),
          row.delta === null ? "n/a" : `${row.delta > 0 ? "+" : ""}${formatNumber(row.delta, 4)}`,
          row.status === "CHANGED" ? "MODIFIÉ" : row.status === "ADDED_IN_B" ? "AJOUTÉ (B)" : "ABSENT (B)"
        ])
      }]
    })
  }

  return sections
}

export function buildFastLogPdfSections(state) {
  const compareTab = document.getElementById("tab-comparer")
  if (compareTab?.classList.contains("active") && state.lastComparison) {
    return buildComparisonSections(state.lastComparison)
  }

  if (!state.lastAnalysis) return null

  const analysis = state.lastAnalysis
  const profileId = state.lastAnalysisProfileId || state.activeProfileId
  const profile = state.store.getProfile(profileId)
  const sectionsConfig = state.store.getSections()
  const sectionById = new Map(sectionsConfig.sections.map((s) => [s.id, s]))
  const metricById = new Map(state.store.getMetrics().metrics.map((m) => [m.id, m]))
  const criterionByKey = new Map(profile.criteria.map((c) => [`${c.section}\u0000${c.metric}`, c]))

  const counts = { OK: 0, WARN: 0, ALERT: 0, NA: 0, DISABLED: 0, ERROR: 0 }
  for (const item of analysis.metrics) {
    counts[item.status] = (counts[item.status] ?? 0) + 1
  }
  const evaluated = counts.OK + counts.WARN + counts.ALERT + counts.ERROR
  const scorePct = evaluated > 0 ? Math.round((counts.OK / evaluated) * 100) : null

  const paramMatches = analysis.parameters.filter((p) => p.status === "MATCH").length
  const paramMismatches = analysis.parameters.filter((p) => p.status === "MISMATCH")
  const paramMissing = analysis.parameters.filter((p) => p.status === "MISSING")
  const markerValues = Object.values(analysis.phases.markers)
  const markersFound = markerValues.filter((m) => m.time !== null).length

  const missingMarkersText = analysis.phases.missingMarkers.length > 0
    ? `Repères MSG absents : ${analysis.phases.missingMarkers.join(", ")}`
    : "Tous les repères MSG attendus ont été détectés."

  const pdfSections = [{
    title: "Synthèse du vol — FastLog v2",
    text: `Profil utilisé : ${profile.name} (v${profile.version})\n${missingMarkersText}`,
    tables: [{
      title: "Indicateurs clés du vol",
      headers: ["Indicateur", "Valeur"],
      rows: [
        ["Durée du vol", formatPdfDuration(analysis.flightDurationSeconds)],
        ["Mode de vol détecté", analysis.phases.flightMode === "vertical-only" ? "Vertical seul" : "Transition FW"],
        ["Taux de conformité", scorePct === null ? "n/a" : `${scorePct} % OK (${counts.OK} / ${evaluated})`],
        ["Bilan critères", `${counts.ALERT + counts.ERROR} ALERT, ${counts.WARN} WARN, ${counts.OK} OK, ${counts.NA} n/a`],
        ["Paramètres ArduPilot (pm)", `${paramMismatches.length} écart(s), ${paramMissing.length} absent(s), ${paramMatches} conforme(s)`],
        ["Repères MSG", `${markersFound} / ${markerValues.length}`]
      ]
    }]
  }]

  // Priority table: all ALERT / WARN / ERROR metrics at the top
  const anomalies = analysis.metrics.filter(
    (m) => m.status === "ALERT" || m.status === "WARN" || m.status === "ERROR"
  )
  if (anomalies.length > 0) {
    const anomalySlice = anomalies.slice(0, MAX_PDF_ROWS)
    pdfSections.push({
      title: "Anomalies & points d’attention",
      text: anomalies.length > anomalySlice.length
        ? `${anomalies.length - anomalySlice.length} anomalie(s) supplémentaire(s) omise(s).`
        : "Liste prioritaire des métriques hors tolérance.",
      tables: [{
        title: "Métriques en alerte ou avertissement",
        headers: ["Section", "Métrique", "Valeur", "Seuil", "Statut"],
        rows: anomalySlice.map((item) => {
          const sec = sectionById.get(item.section)
          const def = metricById.get(item.metric)
          const crit = criterionByKey.get(`${item.section}\u0000${item.metric}`)
          return [
            sec?.label ?? item.section,
            def?.label ?? item.metric,
            formatMetricCell(def, item.value),
            crit && def ? formatCriterionThreshold(crit, def) : "—",
            statusLabel(item.status)
          ]
        })
      }]
    })
  }

  // Phase summary table
  const phaseSummaryRows = analysis.phases.sections
    .filter((w) => w.status !== "DISABLED")
    .map((w) => {
      const sec = sectionById.get(w.section)
      const secMetrics = analysis.metrics.filter((m) => m.section === w.section)
      const okCount = secMetrics.filter((m) => m.status === "OK").length
      const warnCount = secMetrics.filter((m) => m.status === "WARN").length
      const alertCount = secMetrics.filter((m) => m.status === "ALERT" || m.status === "ERROR").length
      const span = w.start !== null && w.end !== null
        ? `${formatNumber(w.start, 1)}s -> ${formatNumber(w.end, 1)}s`
        : "n/a"
      return [
        sec?.label ?? w.section,
        w.status === "ACTIVE" ? "OK" : statusLabel(w.status),
        span,
        String(okCount),
        String(warnCount),
        String(alertCount)
      ]
    })

  if (phaseSummaryRows.length > 0) {
    pdfSections.push({
      title: "Bilan par phase de vol",
      text: "",
      tables: [{
        title: "Découpage temporel et compteurs",
        headers: ["Phase", "Fenêtre", "Intervalle", "OK", "WARN", "ALERT"],
        rows: phaseSummaryRows.slice(0, MAX_PDF_ROWS)
      }]
    })
  }

  // Detailed metrics grouped by active section (stay comfortably under MAX_TABLES/MAX_SECTIONS)
  const sortedSections = [...sectionsConfig.sections].sort((a, b) => a.order - b.order)
  for (const sec of sortedSections) {
    if (pdfSections.length >= 34) break
    const secMetrics = analysis.metrics.filter(
      (m) => m.section === sec.id && m.status !== "DISABLED"
    )
    if (secMetrics.length === 0) continue

    const slice = secMetrics.slice(0, MAX_PDF_ROWS)
    pdfSections.push({
      title: `Phase — ${sec.label}`,
      text: secMetrics.length > slice.length
        ? `${secMetrics.length - slice.length} métrique(s) supplémentaire(s) omise(s).`
        : "",
      tables: [{
        title: "",
        headers: ["Métrique", "Clé .am", "Valeur", "Seuil", "Statut"],
        rows: slice.map((item) => {
          const def = metricById.get(item.metric)
          const crit = criterionByKey.get(`${item.section}\u0000${item.metric}`)
          return [
            def?.label ?? item.metric,
            def?.amKey ?? "",
            formatMetricCell(def, item.value),
            crit && def ? formatCriterionThreshold(crit, def) : "—",
            statusLabel(item.status)
          ]
        })
      }]
    })
  }

  // Parameter comparison table (MISMATCH / MISSING first)
  const paramDiffs = [...paramMismatches, ...paramMissing]
  if (paramDiffs.length > 0) {
    const paramSlice = paramDiffs.slice(0, MAX_PDF_ROWS)
    pdfSections.push({
      title: "Comparaison des paramètres ArduPilot (pm)",
      text: `${paramMismatches.length} écart(s), ${paramMissing.length} absent(s), ${paramMatches} conforme(s).`,
      tables: [{
        title: "Écarts par rapport au profil de référence",
        headers: ["Paramètre", "Attendu", "Mesuré", "Statut"],
        rows: paramSlice.map((param) => [
          param.name,
          referenceText(param.expected),
          param.actual === null ? "n/a" : String(param.actual),
          statusLabel(param.status)
        ])
      }]
    })
  } else if (analysis.parameters.length > 0) {
    pdfSections.push({
      title: "Comparaison des paramètres ArduPilot (pm)",
      text: `Tous les paramètres contrôlés (${paramMatches}) sont conformes au profil "${profile.name}".`,
      tables: []
    })
  }

  return pdfSections
}
