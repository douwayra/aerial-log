import { formatCriterionThreshold } from "../dist/config/threshold-format.js"
import { serializeAm, serializeResultsCsv, serializeResultsJson } from "../dist/export/results.js"
import { suggestProfileForLog } from "../dist/roles/role-derivation.js"
import {
  FASTLOG_VERSION,
  downloadTextFile,
  formatNumber,
  referenceText,
  showToast,
  statusClass,
  statusLabel
} from "./state.js"

export function setupAnalyseView(state, workerClient, notifyParent) {
  const dropzone = document.getElementById("bin-dropzone")
  const fileInput = document.getElementById("log-file")
  const chooseLogBtn = document.getElementById("choose-log")
  const prfInput = document.getElementById("prf-file")
  const choosePrfBtn = document.getElementById("choose-prf")
  const fileNameEl = document.getElementById("file-name")
  const profileSelect = document.getElementById("analyse-profile-select")
  const reanalyzeBtn = document.getElementById("reanalyze-btn")
  const exportAmBtn = document.getElementById("export-am-btn")
  const exportCsvBtn = document.getElementById("export-csv-btn")
  const exportJsonBtn = document.getElementById("export-json-btn")
  const progressWrap = document.getElementById("analyse-progress-wrap")
  const progressBar = document.getElementById("analyse-progress-bar")
  const statusEl = document.getElementById("status")
  const summaryEl = document.getElementById("summary")
  const prfStatusEl = document.getElementById("prf-status")
  const statusCountsEl = document.getElementById("status-counts")
  const missingBanner = document.getElementById("missing-markers-banner")
  const suggestionBanner = document.getElementById("profile-suggestion-banner")
  const timelineFrise = document.getElementById("timeline-frise")
  const markersPills = document.getElementById("markers-pills")
  const filterAlertOnly = document.getElementById("filter-alert-only")
  const alertNavGroup = document.getElementById("alert-nav-group")
  const alertPrevBtn = document.getElementById("alert-prev-btn")
  const alertNextBtn = document.getElementById("alert-next-btn")
  const alertNavCounter = document.getElementById("alert-nav-counter")
  const activePhaseFilterEl = document.getElementById("active-phase-filter")
  const searchInput = document.getElementById("analyse-search")
  const sectionCardsEl = document.getElementById("section-cards")
  const kpiDurationEl = document.getElementById("kpi-duration")
  const kpiModeEl = document.getElementById("kpi-mode")
  const kpiProfileEl = document.getElementById("kpi-profile")
  const kpiFrameEl = document.getElementById("kpi-frame")
  const kpiScoreEl = document.getElementById("kpi-score")
  const kpiAlertsEl = document.getElementById("kpi-alerts")
  const kpiParamsEl = document.getElementById("kpi-params")
  const kpiParamsSubEl = document.getElementById("kpi-params-sub")
  const kpiMarkersEl = document.getElementById("kpi-markers")
  const kpiMarkersSubEl = document.getElementById("kpi-markers-sub")
  const parameterSummaryEl = document.getElementById("parameter-summary")
  const parameterRowsEl = document.getElementById("parameter-rows")
  const chartDrawer = document.getElementById("chart-drawer")
  const chartTitle = document.getElementById("chart-title")
  const chartSubtitle = document.getElementById("chart-subtitle")
  const chartContainer = document.getElementById("plotly-chart")
  const closeChartBtn = document.getElementById("close-chart-btn")
  const chartOverlayToggle = document.getElementById("chart-overlay-toggle")
  const chartPhasesToggle = document.getElementById("chart-phases-toggle")
  const chartClearBtn = document.getElementById("chart-clear-btn")
  const chartSeriesPills = document.getElementById("chart-series-pills")
  const schematicProfileTagEl = document.getElementById("schematic-profile-tag")
  const schematicNoteEl = document.getElementById("schematic-note")
  const schematicRolesEl = document.getElementById("schematic-roles")

  const MAX_OVERLAY_METRICS = 4
  let busy = false
  let selectedPhaseId = null
  let pinnedSeries = []
  let alertRows = []
  let activeAlertCursor = -1

  function setStatus(message, isError = false) {
    statusEl.textContent = message
    statusEl.classList.toggle("error", isError)
  }

  function setProgress(percent) {
    if (percent === null) {
      progressWrap.hidden = true
      progressBar.style.width = "0%"
      return
    }
    progressWrap.hidden = false
    progressBar.style.width = `${Math.max(0, Math.min(100, percent))}%`
  }

  function renderDroneSchematic(profile) {
    if (!schematicRolesEl || !profile) return
    if (schematicProfileTagEl) {
      schematicProfileTagEl.textContent = `${profile.name} • ${profile.frame.vtolMotors} moteurs VTOL (${profile.frame.layout})`
    }
    if (schematicNoteEl) {
      schematicNoteEl.textContent = profile.frame.vtolMotors >= 8
        ? "Canaux RCOU du profil actif (Octa coaxial : les 4 moteurs inférieurs utilisent C15–C18 sous C5–C8) :"
        : "Correspondance des canaux RCOU configurée dans le profil actif :"
    }
    schematicRolesEl.replaceChildren()
    const channelRoles = Object.entries(profile.roles ?? {})
      .filter(([, binding]) => binding?.kind === "channels")
    if (channelRoles.length === 0) {
      const empty = document.createElement("span")
      empty.className = "muted-text"
      empty.textContent = "Aucun rôle RCOU défini dans ce profil."
      schematicRolesEl.append(empty)
      return
    }
    for (const [roleName, binding] of channelRoles) {
      const chip = document.createElement("div")
      chip.className = "schematic-role-chip"
      const label = document.createElement("span")
      label.textContent = roleName
      const chans = document.createElement("code")
      chans.textContent = binding.channels.join(", ")
      chip.append(label, chans)
      schematicRolesEl.append(chip)
    }
  }

  function populateProfiles() {
    const profiles = state.store.listProfiles()
    profileSelect.replaceChildren()
    for (const profile of profiles) {
      const option = document.createElement("option")
      option.value = profile.id
      option.textContent = `${profile.name} (v${profile.version})`
      profileSelect.append(option)
    }
    if (state.activeProfileId && state.store.hasProfile(state.activeProfileId)) {
      profileSelect.value = state.activeProfileId
      const active = state.store.getProfile(state.activeProfileId)
      if (kpiProfileEl) kpiProfileEl.textContent = active.name
      if (kpiFrameEl) kpiFrameEl.textContent = `v${active.version} • ${active.frame.vtolMotors} moteurs (${active.frame.layout})`
      renderDroneSchematic(active)
    }
  }

  function renderTimeline(result) {
    const sections = state.store.getSections()
    const sectionById = new Map(sections.sections.map((s) => [s.id, s]))
    const activeWindows = result.phases.sections.filter((w) => w.start !== null && w.end !== null && w.end > w.start)

    timelineFrise.replaceChildren()
    if (activeWindows.length === 0) {
      const p = document.createElement("p")
      p.className = "muted-text"
      p.textContent = "Aucune fenêtre temporelle complète détectée."
      timelineFrise.append(p)
    } else {
      const minTime = Math.min(...activeWindows.map((w) => w.start))
      const maxTime = Math.max(...activeWindows.map((w) => w.end))
      const span = Math.max(1, maxTime - minTime)

      const phaseRow = document.createElement("div")
      phaseRow.className = "frise-track"
      const phaseIds = new Set(["to", "tr", "cr_away", "cr_ret", "ab", "la", "vclimb", "vdesc"])
      let toggle = false
      for (const window of activeWindows) {
        if (!phaseIds.has(window.section)) continue
        const seg = document.createElement("div")
        seg.className = `frise-seg ${toggle ? "alt" : ""}${selectedPhaseId === window.section ? " selected" : ""}`
        toggle = !toggle
        const left = ((window.start - minTime) / span) * 100
        const width = Math.max(2, ((window.end - window.start) / span) * 100)
        seg.style.left = `${left}%`
        seg.style.width = `${width}%`
        const label = sectionById.get(window.section)?.label ?? window.section
        seg.textContent = `${window.section} (${Math.round(window.end - window.start)}s)`
        seg.title = `${label} : ${window.start.toFixed(1)}s → ${window.end.toFixed(1)}s (cliquer pour filtrer)`
        seg.addEventListener("click", () => {
          selectedPhaseId = selectedPhaseId === window.section ? null : window.section
          renderResults()
        })
        phaseRow.append(seg)
      }
      timelineFrise.append(phaseRow)
    }

    if (activePhaseFilterEl) {
      if (selectedPhaseId) {
        activePhaseFilterEl.textContent = `Phase : ${selectedPhaseId} ✕`
        activePhaseFilterEl.hidden = false
      } else {
        activePhaseFilterEl.hidden = true
      }
    }

    markersPills.replaceChildren()
    for (const def of sections.markers) {
      const detected = result.phases.markers[def.id]
      const pill = document.createElement("span")
      const found = detected && detected.time !== null
      pill.className = `marker-pill${found ? "" : " missing"}`
      pill.textContent = found
        ? `${def.id}: ${detected.time.toFixed(1)}s${detected.times.length > 1 ? ` (×${detected.times.length})` : ""}`
        : `${def.id}: absent`
      pill.title = `Texte recherché : "${def.text}"`
      markersPills.append(pill)
    }

    if (result.phases.missingMarkers.length > 0) {
      missingBanner.textContent = `Repères manquants : ${result.phases.missingMarkers.join(", ")}. Les sections dépendantes sont marquées MISSING_PHASE.`
      missingBanner.hidden = false
    } else {
      missingBanner.hidden = true
    }
  }

  function renderResults() {
    const result = state.lastAnalysis
    const parsed = state.lastParsedLog
    if (!result || !parsed) return

    const profile = state.store.getProfile(state.activeProfileId)
    const sections = state.store.getSections()
    const metricsConfig = state.store.getMetrics()
    const metricById = new Map(metricsConfig.metrics.map((m) => [m.id, m]))
    const criterionByKey = new Map(profile.criteria.map((c) => [`${c.section}\u0000${c.metric}`, c]))

    const counts = result.metrics.reduce((acc, item) => {
      acc[item.status] = (acc[item.status] ?? 0) + 1
      return acc
    }, {})

    const durationText = result.flightDurationSeconds !== null
      ? `Vol ${(result.flightDurationSeconds / 60).toFixed(1)} min (${Math.round(result.flightDurationSeconds)} s)`
      : "Durée inconnue"
    summaryEl.textContent =
      `${parsed.fileName} • Profil ${profile.name} (v${profile.version}) • ${durationText} • ` +
      `Mode ${result.phases.flightMode} • ${result.phases.missingMarkers.length} repère(s) manquant(s)`

    const totalEvaluated = (counts.OK ?? 0) + (counts.ALERT ?? 0) + (counts.WARN ?? 0)
    const okPct = totalEvaluated > 0 ? Math.round(((counts.OK ?? 0) / totalEvaluated) * 100) : 0
    const paramDiffCount = result.parameters.filter((p) => p.status === "MISMATCH" || p.status === "MISSING").length
    const totalMarkers = sections.markers.length
    const foundMarkers = sections.markers.filter((m) => result.phases.markers[m.id]?.time !== null).length

    if (kpiDurationEl) kpiDurationEl.textContent = result.flightDurationSeconds !== null ? `${(result.flightDurationSeconds / 60).toFixed(1)} min` : "—"
    if (kpiModeEl) kpiModeEl.textContent = `Mode ${result.phases.flightMode}`
    if (kpiProfileEl) kpiProfileEl.textContent = profile.name
    if (kpiFrameEl) kpiFrameEl.textContent = `v${profile.version} • ${profile.frame.vtolMotors} moteurs`
    if (kpiScoreEl) kpiScoreEl.textContent = `${okPct} % OK`
    if (kpiAlertsEl) kpiAlertsEl.textContent = `${counts.ALERT ?? 0} ALERT • ${counts.WARN ?? 0} WARN`
    if (kpiParamsEl) kpiParamsEl.textContent = paramDiffCount === 0 ? "Conforme" : `${paramDiffCount} écart(s)`
    if (kpiParamsSubEl) kpiParamsSubEl.textContent = `${result.parameters.length} comparés`
    if (kpiMarkersEl) kpiMarkersEl.textContent = `${foundMarkers} / ${totalMarkers}`
    if (kpiMarkersSubEl) kpiMarkersSubEl.textContent = result.phases.missingMarkers.length ? `${result.phases.missingMarkers.length} manquant(s)` : "Tous détectés"

    statusCountsEl.replaceChildren()
    for (const status of ["OK", "ALERT", "WARN", "NA", "DISABLED", "ERROR"]) {
      const count = counts[status] ?? 0
      const pill = document.createElement("span")
      pill.className = `count-pill ${statusClass(status)}`
      pill.textContent = `${statusLabel(status)} ${count}`
      statusCountsEl.append(pill)
    }

    renderTimeline(result)

    const alertOnly = filterAlertOnly.checked
    const search = searchInput.value.trim().toLowerCase()
    const windowBySection = new Map(result.phases.sections.map((w) => [w.section, w]))
    const orderedSections = [...sections.sections].sort((a, b) => a.order - b.order)

    sectionCardsEl.replaceChildren()
    alertRows = []
    activeAlertCursor = -1
    let visibleCards = 0

    for (const secDef of orderedSections) {
      if (selectedPhaseId && secDef.id !== selectedPhaseId) continue
      const window = windowBySection.get(secDef.id)
      if (!window || window.status === "DISABLED") continue

      const sectionResults = result.metrics.filter((m) => m.section === secDef.id)
      if (sectionResults.length === 0 && secDef.id !== "pm") continue

      const okCount = sectionResults.filter((m) => m.status === "OK").length
      const alertCount = sectionResults.filter((m) => m.status === "ALERT").length
      const warnCount = sectionResults.filter((m) => m.status === "WARN").length

      const filteredRows = sectionResults.filter((evaluation) => {
        if (alertOnly && evaluation.status !== "ALERT" && evaluation.status !== "WARN") return false
        if (!search) return true
        const metric = metricById.get(evaluation.metric)
        const hay = `${secDef.id} ${secDef.label} ${evaluation.metric} ${metric?.label ?? ""} ${metric?.amKey ?? ""}`.toLowerCase()
        return hay.includes(search)
      })

      if (filteredRows.length === 0 && (alertOnly || search)) continue
      visibleCards += 1

      const card = document.createElement("article")
      const severityClass = window.status === "MISSING_PHASE"
        ? "is-missing"
        : alertCount > 0
          ? "has-alert"
          : warnCount > 0
            ? "has-warn"
            : ""
      card.className = `card section-card ${severityClass}`.trim()

      const head = document.createElement("div")
      head.className = "section-card-head"
      const title = document.createElement("h3")
      title.textContent = `${secDef.id} — ${secDef.label}`
      const countsSpan = document.createElement("span")
      countsSpan.className = "section-card-counts"
      countsSpan.innerHTML = `OK ${okCount} / <span class="${alertCount ? "has-alert" : ""}">AL ${alertCount}</span>${warnCount ? ` / W ${warnCount}` : ""}`
      head.append(title, countsSpan)
      card.append(head)

      if (window.status === "MISSING_PHASE") {
        const missingNote = document.createElement("div")
        missingNote.className = "alert-banner"
        missingNote.style.marginBottom = "8px"
        missingNote.textContent = `Phase absente (repères manquants : ${window.missingMarkers.join(", ") || "fenêtre invalide"})`
        card.append(missingNote)
      }

      const wrap = document.createElement("div")
      wrap.className = "table-wrap"
      const table = document.createElement("table")
      const tbody = document.createElement("tbody")

      for (const evaluation of filteredRows) {
        const metric = metricById.get(evaluation.metric)
        const criterion = criterionByKey.get(`${evaluation.section}\u0000${evaluation.metric}`)
        const tr = document.createElement("tr")
        tr.className = "metric-row-clickable"
        tr.title = evaluation.reason
          ? `${evaluation.reason} — Cliquer pour voir la courbe`
          : "Cliquer pour afficher la courbe Plotly"

        const nameTd = document.createElement("td")
        nameTd.textContent = evaluation.metric
        nameTd.title = metric?.description || metric?.label || evaluation.metric

        const valTd = document.createElement("td")
        valTd.className = "metric-val-cell"
        valTd.textContent = evaluation.value === null
          ? "n/a"
          : `${formatNumber(evaluation.value, metric?.decimals ?? 2)}${metric?.unit ? ` ${metric.unit}` : ""}`

        const threshTd = document.createElement("td")
        threshTd.className = "muted-text"
        threshTd.textContent = criterion
          ? formatCriterionThreshold(criterion, metric?.unit ?? "")
          : "—"

        const stateTd = document.createElement("td")
        const badge = document.createElement("span")
        badge.className = statusClass(evaluation.status)
        badge.textContent = statusLabel(evaluation.status)
        stateTd.append(badge)

        tr.append(nameTd, valTd, threshTd, stateTd)
        if (evaluation.status === "ALERT" || evaluation.status === "WARN" || evaluation.status === "ERROR") {
          alertRows.push(tr)
        }
        tr.addEventListener("click", (event) =>
          openMetricChart(evaluation, metric, criterion, window, {
            overlay: event.ctrlKey || event.shiftKey
          })
        )
        tbody.append(tr)
      }

      table.append(tbody)
      wrap.append(table)
      card.append(wrap)
      sectionCardsEl.append(card)
    }

    if (visibleCards === 0) {
      const empty = document.createElement("div")
      empty.className = "card empty-card"
      empty.textContent = "Aucun critère ne correspond aux filtres actifs."
      sectionCardsEl.append(empty)
    }

    updateAlertNavUi()
    renderParameters(result)
    exportAmBtn.disabled = false
    exportCsvBtn.disabled = false
    exportJsonBtn.disabled = false
  }

  function renderParameters(result) {
    const failed = result.parameters.filter((p) => p.status === "MISMATCH" || p.status === "MISSING")
    const ignored = result.parameters.filter((p) => p.status === "IGNORED").length
    const matched = result.parameters.filter((p) => p.status === "MATCH").length
    parameterSummaryEl.textContent =
      `${result.parameters.length} paramètres comparés • ${matched} conformes • ${failed.length} écart(s) • ${ignored} ignoré(s).`

    parameterRowsEl.replaceChildren()
    const display = failed.length
      ? failed
      : result.parameters.filter((p) => p.status === "MATCH").slice(0, 25)

    if (display.length === 0) {
      const tr = document.createElement("tr")
      const td = document.createElement("td")
      td.colSpan = 4
      td.className = "empty-state"
      td.textContent = "Aucun paramètre de référence configuré dans ce profil."
      tr.append(td)
      parameterRowsEl.append(tr)
      return
    }

    for (const param of display) {
      const tr = document.createElement("tr")
      const values = [
        param.name,
        referenceText(param.expected),
        param.actual === null ? "Absent" : String(param.actual)
      ]
      for (const text of values) {
        const td = document.createElement("td")
        td.textContent = text
        tr.append(td)
      }
      const td = document.createElement("td")
      const badge = document.createElement("span")
      badge.className = statusClass(param.status)
      badge.textContent = statusLabel(param.status)
      td.append(badge)
      tr.append(td)
      parameterRowsEl.append(tr)
    }
  }

  function renderSeriesPills(palette) {
    if (!chartSeriesPills || !chartClearBtn) return
    chartSeriesPills.replaceChildren()
    if (pinnedSeries.length <= 1) {
      chartSeriesPills.hidden = true
      chartClearBtn.hidden = true
      return
    }
    chartSeriesPills.hidden = false
    chartClearBtn.hidden = false
    chartClearBtn.textContent = `Vider (${pinnedSeries.length})`
    pinnedSeries.forEach((entry, index) => {
      const pill = document.createElement("span")
      pill.className = "chart-series-pill"
      pill.style.borderColor = palette[index % palette.length]
      const label = document.createElement("span")
      label.textContent = `${entry.evaluation.section} • ${entry.metric?.label ?? entry.evaluation.metric}`
      const removeBtn = document.createElement("button")
      removeBtn.type = "button"
      removeBtn.title = "Retirer du graphique"
      removeBtn.textContent = "×"
      removeBtn.addEventListener("click", () => {
        pinnedSeries = pinnedSeries.filter((item) => item.key !== entry.key)
        if (pinnedSeries.length === 0) {
          chartDrawer.hidden = true
          return
        }
        void renderPinnedChart(false)
      })
      pill.append(label, removeBtn)
      chartSeriesPills.append(pill)
    })
  }

  async function renderPinnedChart(shouldScroll = true) {
    const plotly = globalThis.Plotly
    if (!plotly || pinnedSeries.length === 0) return

    const primary = pinnedSeries[0]
    chartDrawer.hidden = false
    if (pinnedSeries.length === 1) {
      chartTitle.textContent = `${primary.evaluation.section} • ${primary.metric?.label ?? primary.evaluation.metric}`
      chartSubtitle.textContent =
        `Valeur : ${primary.evaluation.value === null ? "n/a" : formatNumber(primary.evaluation.value, primary.metric?.decimals ?? 2)} ${primary.metric?.unit ?? ""} (${primary.evaluation.status}) — Ctrl+Clic pour superposer`
    } else {
      chartTitle.textContent = `Superposition multi-courbes (${pinnedSeries.length} métriques)`
      chartSubtitle.textContent = pinnedSeries
        .map((s) => `${s.metric?.label ?? s.evaluation.metric}${s.metric?.unit ? ` (${s.metric.unit})` : ""}`)
        .join("  +  ")
    }
    chartContainer.innerHTML = ""

    const isDark = document.documentElement.dataset.theme !== "light"
    const palette = isDark
      ? ["#38d0c4", "#5aa9ff", "#f7c35c", "#ff8b92", "#9f8cff", "#59d9a4", "#ff9e64", "#7bdff2"]
      : ["#147d78", "#1f5f99", "#c58417", "#b22f39", "#6a4c93", "#1d8f58", "#d96b27", "#2b8cbe"]

    renderSeriesPills(palette)

    const primaryUnit = primary.metric?.unit || ""
    const secondaryUnits = []
    let colorCursor = 0
    const data = []

    for (const entry of pinnedSeries) {
      const unit = entry.metric?.unit || ""
      const useSecondaryAxis = pinnedSeries.length > 1 && unit !== primaryUnit
      if (useSecondaryAxis && unit && !secondaryUnits.includes(unit)) {
        secondaryUnits.push(unit)
      }
      const entryLabel = entry.metric?.label ?? entry.evaluation.metric
      for (const trace of entry.traces) {
        const color = palette[colorCursor % palette.length]
        colorCursor += 1
        data.push({
          type: "scatter",
          mode: "lines",
          name: pinnedSeries.length > 1 ? `${entryLabel} (${trace.label})` : trace.label,
          yaxis: useSecondaryAxis ? "y2" : "y",
          line: { color, width: 1.8 },
          x: trace.samples.map((s) => s.time),
          y: trace.samples.map((s) => s.value)
        })
      }
    }

    if (data.length === 0) {
      chartContainer.innerHTML = `<p class="empty-state">Aucune série temporelle brute exploitable pour cette métrique.</p>`
      if (shouldScroll) chartDrawer.scrollIntoView({ behavior: "smooth", block: "nearest" })
      return
    }

    const shapes = []
    const annotations = []
    const focusedSections = new Set(pinnedSeries.map((s) => s.evaluation.section))

    if (chartPhasesToggle?.checked && state.lastAnalysis?.phases?.sections) {
      const sectionById = new Map(state.store.getSections().sections.map((s) => [s.id, s]))
      const phasePalette = [
        "rgba(56, 208, 196, 0.10)",
        "rgba(90, 169, 255, 0.10)",
        "rgba(247, 195, 92, 0.10)",
        "rgba(159, 140, 255, 0.10)",
        "rgba(89, 217, 164, 0.10)",
        "rgba(255, 139, 146, 0.10)"
      ]
      const activeWindows = state.lastAnalysis.phases.sections.filter(
        (w) => w.status === "ACTIVE" && w.start !== null && w.end !== null && w.end > w.start
      )
      activeWindows.forEach((win, idx) => {
        const isFocused = focusedSections.has(win.section)
        const secDef = sectionById.get(win.section)
        shapes.push({
          type: "rect",
          xref: "x",
          yref: "paper",
          x0: win.start,
          x1: win.end,
          y0: 0,
          y1: 1,
          fillcolor: isFocused
            ? (isDark ? "rgba(24, 164, 156, 0.20)" : "rgba(20, 125, 120, 0.15)")
            : phasePalette[idx % phasePalette.length],
          line: {
            width: isFocused ? 1.2 : 0.5,
            color: isFocused
              ? (isDark ? "rgba(56, 208, 196, 0.7)" : "rgba(20, 125, 120, 0.55)")
              : "rgba(148, 163, 184, 0.25)"
          }
        })
        annotations.push({
          x: (win.start + win.end) / 2,
          y: 1.02,
          xref: "x",
          yref: "paper",
          text: secDef?.id ?? win.section,
          showarrow: false,
          font: {
            size: 10,
            color: isFocused
              ? (isDark ? "#5eead4" : "#0f766e")
              : (isDark ? "#94a3b8" : "#64748b")
          }
        })
      })
    } else if (primary.window.start !== null && primary.window.end !== null) {
      shapes.push({
        type: "rect",
        xref: "x",
        yref: "paper",
        x0: primary.window.start,
        x1: primary.window.end,
        y0: 0,
        y1: 1,
        fillcolor: isDark ? "rgba(24, 164, 156, 0.16)" : "rgba(20, 125, 120, 0.12)",
        line: { width: 1, color: isDark ? "rgba(56, 208, 196, 0.65)" : "rgba(20, 125, 120, 0.5)" }
      })
    }

    if (pinnedSeries.length === 1) {
      if (primary.criterion?.min !== null && primary.criterion?.min !== undefined) {
        shapes.push({
          type: "line",
          xref: "paper",
          yref: "y",
          x0: 0,
          x1: 1,
          y0: primary.criterion.min,
          y1: primary.criterion.min,
          line: { color: isDark ? "#ff8b92" : "#b22f39", width: 1.5, dash: "dash" }
        })
      }
      if (primary.criterion?.max !== null && primary.criterion?.max !== undefined) {
        shapes.push({
          type: "line",
          xref: "paper",
          yref: "y",
          x0: 0,
          x1: 1,
          y0: primary.criterion.max,
          y1: primary.criterion.max,
          line: { color: isDark ? "#ff8b92" : "#b22f39", width: 1.5, dash: "dash" }
        })
      }
    }

    const layout = {
      paper_bgcolor: "rgba(0,0,0,0)",
      plot_bgcolor: isDark ? "#0e1b23" : "#fafcfd",
      font: { color: isDark ? "#d6e2e8" : "#17212b", size: 11 },
      margin: { t: 42, r: secondaryUnits.length > 0 ? 58 : 20, b: 44, l: 56 },
      xaxis: {
        title: "Temps vol (s)",
        gridcolor: isDark ? "#203643" : "#e3eaee",
        zerolinecolor: isDark ? "#29414d" : "#cfd9de"
      },
      yaxis: {
        title: primaryUnit || primary.evaluation.metric,
        gridcolor: isDark ? "#203643" : "#e3eaee",
        zerolinecolor: isDark ? "#29414d" : "#cfd9de"
      },
      shapes,
      annotations,
      legend: { orientation: "h", y: 1.18 }
    }

    if (secondaryUnits.length > 0) {
      layout.yaxis2 = {
        title: secondaryUnits.join(" / "),
        overlaying: "y",
        side: "right",
        showgrid: false,
        zeroline: false
      }
    }

    await plotly.newPlot(chartContainer, data, layout, { responsive: true, displaylogo: false })
    if (shouldScroll) chartDrawer.scrollIntoView({ behavior: "smooth", block: "nearest" })
  }

  async function openMetricChart(evaluation, metric, criterion, window, options = {}) {
    const plotly = globalThis.Plotly
    if (!plotly) {
      showToast("Plotly n'est pas disponible pour afficher la courbe.", true)
      return
    }

    const key = `${evaluation.section}\u0000${evaluation.metric}`
    const shouldOverlay = Boolean(options.overlay || chartOverlayToggle?.checked) && pinnedSeries.length > 0

    try {
      const profile = state.store.getProfile(state.activeProfileId)
      const seriesResult = await workerClient.getMetricSeries({
        metricId: evaluation.metric,
        profile,
        metrics: state.store.getMetrics(),
        maxPoints: 2500
      })

      if (!seriesResult.traces.length) {
        if (!shouldOverlay) {
          pinnedSeries = []
          chartDrawer.hidden = false
          chartTitle.textContent = `${evaluation.section} • ${metric?.label ?? evaluation.metric}`
          chartSubtitle.textContent = ""
          renderSeriesPills([])
          chartContainer.innerHTML = `<p class="empty-state">Aucune série temporelle brute exploitable pour cette métrique.</p>`
          chartDrawer.scrollIntoView({ behavior: "smooth", block: "nearest" })
        } else {
          showToast(`Aucune série temporelle exploitable pour ${metric?.label ?? evaluation.metric}.`, true)
        }
        return
      }

      const entry = { key, evaluation, metric, criterion, window, traces: seriesResult.traces }
      if (!shouldOverlay) {
        pinnedSeries = [entry]
      } else {
        const existingIndex = pinnedSeries.findIndex((item) => item.key === key)
        if (existingIndex >= 0) {
          pinnedSeries[existingIndex] = entry
        } else if (pinnedSeries.length >= MAX_OVERLAY_METRICS) {
          showToast(`Maximum ${MAX_OVERLAY_METRICS} métriques superposées en simultané.`, true)
          return
        } else {
          pinnedSeries = [...pinnedSeries, entry]
        }
      }

      await renderPinnedChart(true)
    } catch (error) {
      chartDrawer.hidden = false
      chartContainer.innerHTML = `<p class="empty-state">Erreur graphique : ${error instanceof Error ? error.message : String(error)}</p>`
    }
  }

  async function runAnalysisOnly() {
    if (!state.lastParsedLog || busy) return
    busy = true
    reanalyzeBtn.disabled = true
    setProgress(65)
    setStatus("Calcul des phases, métriques et paramètres…")

    try {
      const profile = state.store.getProfile(state.activeProfileId)
      const result = await workerClient.analyze({
        profile,
        sections: state.store.getSections(),
        metrics: state.store.getMetrics(),
        parameterExclusions: state.store.getExclusions()
      })
      state.lastAnalysis = result
      state.lastAnalysisProfileId = profile.id
      setProgress(100)
      renderResults()
      state.notify()
      setStatus(`Analyse terminée avec le profil "${profile.name}".`)
      notifyParent("AERAL_PILOT_FILE_ACCEPTED", { name: state.lastParsedLog.fileName })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      setStatus(message, true)
      notifyParent("AERAL_PILOT_FILE_ERROR", { name: state.lastFileName, error: message })
    } finally {
      busy = false
      reanalyzeBtn.disabled = !state.lastParsedLog
      setTimeout(() => setProgress(null), 400)
    }
  }

  async function loadAndAnalyzeBin(fileName, bytes) {
    if (busy) {
      const message = "Une analyse est déjà en cours."
      setStatus(message, true)
      notifyParent("AERAL_PILOT_FILE_ERROR", { name: fileName, error: message })
      return
    }
    if (!fileName.toLowerCase().endsWith(".bin")) {
      const message = "FastLog v2 accepte uniquement les journaux .bin."
      setStatus(message, true)
      notifyParent("AERAL_PILOT_FILE_ERROR", { name: fileName, error: message })
      return
    }
    if (!state.activeProfileId || !state.store.hasProfile(state.activeProfileId)) {
      const message = "Sélectionnez un profil de drone avant d’analyser."
      setStatus(message, true)
      return
    }

    busy = true
    chooseLogBtn.disabled = true
    reanalyzeBtn.disabled = true
    state.lastFileName = fileName
    fileNameEl.textContent = fileName
    chartDrawer.hidden = true
    pinnedSeries = []
    setProgress(25)
    setStatus("Décodage du .bin dans le Web Worker…")

    try {
      const parsed = await workerClient.parseOwned(fileName, bytes)
      state.lastParsedLog = parsed
      setProgress(65)
      busy = false
      await runAnalysisOnly()
      updateProfileSuggestion()
    } catch (error) {
      busy = false
      const message = error instanceof Error ? error.message : String(error)
      setStatus(message, true)
      summaryEl.textContent = "L’analyse a échoué. Vérifiez le fichier .bin et réessayez."
      notifyParent("AERAL_PILOT_FILE_ERROR", { name: fileName, error: message })
      setProgress(null)
    } finally {
      chooseLogBtn.disabled = false
      reanalyzeBtn.disabled = !state.lastParsedLog
    }
  }

  function buildExportInput() {
    const profile = state.store.getProfile(state.activeProfileId)
    const sections = state.store.getSections()
    const metricsConfig = state.store.getMetrics()
    const result = state.lastAnalysis
    if (!result) throw new Error("Aucune analyse disponible à exporter.")
    return {
      metadata: {
        fastlogVersion: FASTLOG_VERSION,
        profileId: profile.id,
        profileVersion: profile.version
      },
      metrics: Object.fromEntries(metricsConfig.metrics.map((m) => [m.id, m])),
      criteria: profile.criteria,
      sections: sections.sections,
      windows: result.phases.sections,
      results: result.metrics,
      timeReader: Object.fromEntries(
        Object.entries(result.phases.markers).map(([id, marker]) => [id, marker.time])
      ),
      prfText: state.lastPrfText || undefined,
      parameterResults: result.parameters
    }
  }

  function exportBaseName() {
    return (state.lastFileName || "fastlog").replace(/\.bin$/i, "")
  }

  chooseLogBtn.addEventListener("click", () => fileInput.click())
  fileInput.addEventListener("change", async () => {
    const file = fileInput.files?.[0]
    if (!file) return
    await loadAndAnalyzeBin(file.name, await file.arrayBuffer())
    fileInput.value = ""
  })

  choosePrfBtn.addEventListener("click", () => prfInput.click())
  prfInput.addEventListener("change", async () => {
    const file = prfInput.files?.[0]
    if (!file) return
    state.lastPrfText = await file.text()
    prfStatusEl.textContent = `Fiche .prf chargée : ${file.name}`
    prfInput.value = ""
    showToast(`Fiche .prf "${file.name}" associée pour l'export .am.`)
  })

  dropzone.addEventListener("dragover", (event) => {
    event.preventDefault()
    dropzone.classList.add("drag-over")
  })
  dropzone.addEventListener("dragleave", () => dropzone.classList.remove("drag-over"))
  dropzone.addEventListener("drop", async (event) => {
    event.preventDefault()
    dropzone.classList.remove("drag-over")
    const files = [...(event.dataTransfer?.files ?? [])]
    const prf = files.find((f) => f.name.toLowerCase().endsWith(".prf"))
    if (prf) {
      state.lastPrfText = await prf.text()
      prfStatusEl.textContent = `Fiche .prf chargée : ${prf.name}`
    }
    const bin = files.find((f) => f.name.toLowerCase().endsWith(".bin"))
    if (bin) {
      await loadAndAnalyzeBin(bin.name, await bin.arrayBuffer())
    } else if (!prf) {
      setStatus("Déposez un fichier .bin (et optionnellement son .prf).", true)
    }
  })

  function updateAlertNavUi() {
    if (!alertNavGroup || !alertNavCounter) return
    if (alertRows.length === 0) {
      alertNavGroup.hidden = true
      alertNavCounter.textContent = "0 / 0"
      return
    }
    alertNavGroup.hidden = false
    alertNavCounter.textContent = activeAlertCursor >= 0
      ? `${activeAlertCursor + 1} / ${alertRows.length}`
      : `— / ${alertRows.length} alerte${alertRows.length > 1 ? "s" : ""}`
  }

  function stepAlert(delta) {
    if (alertRows.length === 0) return
    for (const row of alertRows) row.classList.remove("alert-row-focused")
    if (activeAlertCursor < 0) {
      activeAlertCursor = delta >= 0 ? 0 : alertRows.length - 1
    } else {
      activeAlertCursor = (activeAlertCursor + delta + alertRows.length) % alertRows.length
    }
    const targetRow = alertRows[activeAlertCursor]
    targetRow.classList.add("alert-row-focused")
    targetRow.scrollIntoView({ behavior: "smooth", block: "center" })
    updateAlertNavUi()
  }
  function updateProfileSuggestion() {
    if (!suggestionBanner) return
    const parsed = state.lastParsedLog
    if (!parsed || !parsed.hasParameterMessage) {
      suggestionBanner.hidden = true
      return
    }
    const suggestion = suggestProfileForLog(
      state.store.listProfiles(),
      parsed.parameters,
      state.activeProfileId
    )
    if (!suggestion) {
      suggestionBanner.hidden = true
      return
    }
    const suggestedProfile = state.store.getProfile(suggestion.profileId)
    suggestionBanner.replaceChildren()
    const text = document.createElement("span")
    text.textContent = `Suggestion (PO-3) : ce journal correspond à "${suggestedProfile.name}" (${suggestion.reason}). `
    const btn = document.createElement("button")
    btn.type = "button"
    btn.className = "btn btn-secondary btn-sm"
    btn.textContent = "Basculer et réanalyser"
    btn.addEventListener("click", async () => {
      state.setActiveProfileId(suggestedProfile.id)
      suggestionBanner.hidden = true
      await runAnalysisOnly()
    })
    suggestionBanner.append(text, btn)
    suggestionBanner.hidden = false
  }

  profileSelect.addEventListener("change", async () => {
    state.setActiveProfileId(profileSelect.value)
    if (state.lastParsedLog) {
      await runAnalysisOnly()
      updateProfileSuggestion()
    }
  })

  reanalyzeBtn.addEventListener("click", () => runAnalysisOnly())
  filterAlertOnly.addEventListener("change", () => renderResults())
  alertPrevBtn?.addEventListener("click", () => stepAlert(-1))
  alertNextBtn?.addEventListener("click", () => stepAlert(1))
  window.addEventListener("keydown", (event) => {
    const analyseTab = document.getElementById("tab-analyse")
    if (!analyseTab?.classList.contains("active")) return
    if (!document.getElementById("app-modal")?.hidden || !document.getElementById("guide-modal")?.hidden) return
    const tag = event.target?.tagName
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || event.target?.isContentEditable) return
    if (event.key === "]" || (event.altKey && (event.key === "ArrowRight" || event.key === "ArrowDown")) || (event.key === "n" && !event.ctrlKey && !event.metaKey)) {
      event.preventDefault()
      stepAlert(1)
    } else if (event.key === "[" || (event.altKey && (event.key === "ArrowLeft" || event.key === "ArrowUp")) || (event.key === "p" && !event.ctrlKey && !event.metaKey)) {
      event.preventDefault()
      stepAlert(-1)
    }
  })
  activePhaseFilterEl?.addEventListener("click", () => {
    selectedPhaseId = null
    renderResults()
  })
  searchInput.addEventListener("input", () => renderResults())
  closeChartBtn.addEventListener("click", () => {
    chartDrawer.hidden = true
    pinnedSeries = []
  })
  chartClearBtn?.addEventListener("click", () => {
    if (pinnedSeries.length <= 1) return
    pinnedSeries = [pinnedSeries[0]]
    void renderPinnedChart(false)
  })
  chartPhasesToggle?.addEventListener("change", () => {
    if (!chartDrawer.hidden && pinnedSeries.length > 0) {
      void renderPinnedChart(false)
    }
  })
  window.addEventListener("fastlog:theme-change", () => {
    if (!chartDrawer.hidden && pinnedSeries.length > 0) {
      void renderPinnedChart(false)
    }
  })

  exportAmBtn.addEventListener("click", () => {
    downloadTextFile(`${exportBaseName()}.am`, serializeAm(buildExportInput()))
  })
  exportCsvBtn.addEventListener("click", () => {
    downloadTextFile(`${exportBaseName()}.csv`, serializeResultsCsv(buildExportInput()), "text/csv;charset=utf-8")
  })
  exportJsonBtn.addEventListener("click", () => {
    downloadTextFile(`${exportBaseName()}.json`, serializeResultsJson(buildExportInput()), "application/json;charset=utf-8")
  })

  state.onChange(() => {
    populateProfiles()
    if (state.lastParsedLog && state.lastAnalysis && state.lastAnalysisProfileId === state.activeProfileId) {
      renderResults()
    }
  })

  populateProfiles()
  const active = state.store.getProfile(state.activeProfileId)
  setStatus(`Prêt • ${state.store.getMetrics().metrics.length} métriques • Profil actif : ${active.name} (v${active.version}).`)

  return {
    loadAndAnalyzeBin,
    runAnalysisOnly
  }
}
