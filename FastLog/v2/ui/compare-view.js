import { DataflashWorkerClient } from "../dist/worker/dataflash-worker-client.js"
import {
  compareFlights,
  serializeFlightComparisonCsv,
  serializeFlightComparisonJson
} from "../dist/compare/flight-comparator.js"
import { suggestProfileForLog } from "../dist/roles/role-derivation.js"
import {
  downloadTextFile,
  formatNumber,
  showToast,
  statusClass,
  statusLabel
} from "./state.js"

const TREND_LABELS = {
  REGRESSION: "RÉGRESSION",
  IMPROVED: "AMÉLIORATION",
  CHANGED: "MODIFIÉ",
  SAME: "IDENTIQUE"
}

const PARAM_STATUS_LABELS = {
  CHANGED: "MODIFIÉ",
  ADDED_IN_B: "AJOUTÉ (B)",
  REMOVED_IN_B: "ABSENT (B)",
  SAME: "IDENTIQUE"
}

function formatDuration(seconds) {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return "—"
  const abs = Math.abs(Math.round(seconds))
  const sign = seconds < 0 ? "-" : ""
  const mins = Math.floor(abs / 60)
  const secs = abs % 60
  return mins > 0 ? `${sign}${mins}m ${String(secs).padStart(2, "0")}s` : `${sign}${secs}s`
}

function formatSignedNumber(value, decimals = 2, unit = "") {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—"
  const prefix = value > 0 ? "+" : ""
  const suffix = unit ? ` ${unit}` : ""
  return `${prefix}${formatNumber(value, decimals)}${suffix}`
}

function buildStatusBadge(status, labelOverride) {
  const span = document.createElement("span")
  span.className = statusClass(status || "na")
  span.textContent = labelOverride ?? statusLabel(status ?? "NA")
  return span
}

function createFlightPayload(fileName, profile, parsed, analysis) {
  let match = 0
  let mismatch = 0
  let missing = 0
  for (const param of analysis.parameters ?? []) {
    if (param.status === "MATCH") match += 1
    else if (param.status === "MISMATCH") mismatch += 1
    else if (param.status === "MISSING") missing += 1
  }
  return {
    fileName,
    profileId: profile.id,
    profileName: profile.name,
    profileVersion: profile.version,
    flightDurationSeconds: analysis.flightDurationSeconds,
    flightMode: analysis.phases.flightMode,
    metrics: analysis.metrics,
    parameters: parsed.parameters,
    referenceParamSummary: { match, mismatch, missing }
  }
}

export function setupCompareView(state) {
  const slotAEl = document.getElementById("compare-slot-a")
  const slotBEl = document.getElementById("compare-slot-b")
  const fileInputA = document.getElementById("compare-a-file")
  const fileInputB = document.getElementById("compare-b-file")
  const chooseBtnA = document.getElementById("compare-a-choose")
  const chooseBtnB = document.getElementById("compare-b-choose")
  const fromAnalyseBtnA = document.getElementById("compare-a-from-analyse")
  const fromAnalyseBtnB = document.getElementById("compare-b-from-analyse")
  const profileSelectA = document.getElementById("compare-a-profile")
  const profileSelectB = document.getElementById("compare-b-profile")
  const statusAEl = document.getElementById("compare-a-status")
  const statusBEl = document.getElementById("compare-b-status")

  const globalStatusEl = document.getElementById("compare-global-status")
  const swapBtn = document.getElementById("compare-swap-btn")
  const exportCsvBtn = document.getElementById("compare-export-csv")
  const exportJsonBtn = document.getElementById("compare-export-json")

  const kpiDurationEl = document.getElementById("compare-kpi-duration")
  const kpiDurationSubEl = document.getElementById("compare-kpi-duration-sub")
  const kpiScoreEl = document.getElementById("compare-kpi-score")
  const kpiScoreSubEl = document.getElementById("compare-kpi-score-sub")
  const kpiAlertsEl = document.getElementById("compare-kpi-alerts")
  const kpiAlertsSubEl = document.getElementById("compare-kpi-alerts-sub")
  const kpiTrendsEl = document.getElementById("compare-kpi-trends")
  const kpiTrendsSubEl = document.getElementById("compare-kpi-trends-sub")
  const kpiParamsEl = document.getElementById("compare-kpi-params")
  const kpiParamsSubEl = document.getElementById("compare-kpi-params-sub")

  const chartCardEl = document.getElementById("compare-chart-card")
  const chartContainerEl = document.getElementById("compare-plotly-chart")

  const sectionFilterEl = document.getElementById("compare-section-filter")
  const trendFilterEl = document.getElementById("compare-trend-filter")
  const searchInputEl = document.getElementById("compare-search")
  const metricRowsEl = document.getElementById("compare-metric-rows")

  const paramOnlyDiffCheck = document.getElementById("compare-param-only-diff")
  const paramIgnoreExcludedCheck = document.getElementById("compare-param-ignore-excluded")
  const paramSearchInputEl = document.getElementById("compare-param-search")
  const paramSummaryEl = document.getElementById("compare-param-summary")
  const paramRowsEl = document.getElementById("compare-param-rows")

  let compareWorker = null
  let busy = false
  let lastComparison = null

  const slots = {
    A: { file: null, payload: null },
    B: { file: null, payload: null }
  }

  function getWorker() {
    if (!compareWorker) {
      compareWorker = new DataflashWorkerClient()
    }
    return compareWorker
  }

  function setGlobalStatus(message, isError = false) {
    globalStatusEl.textContent = message
    globalStatusEl.classList.toggle("error", isError)
  }

  function populateProfiles() {
    const profiles = state.store.listProfiles()
    for (const select of [profileSelectA, profileSelectB]) {
      const prev = select.value || state.activeProfileId
      select.replaceChildren()
      for (const profile of profiles) {
        const opt = document.createElement("option")
        opt.value = profile.id
        opt.textContent = `${profile.name} (v${profile.version})`
        select.append(opt)
      }
      if (state.store.hasProfile(prev)) {
        select.value = prev
      } else if (state.store.hasProfile(state.activeProfileId)) {
        select.value = state.activeProfileId
      }
    }
    updateAnalyseButtons()
  }

  function updateAnalyseButtons() {
    const ready = Boolean(state.lastParsedLog && state.lastAnalysis && !busy)
    fromAnalyseBtnA.disabled = !ready
    fromAnalyseBtnB.disabled = !ready
  }

  function updateSlotStatus(slotKey) {
    const statusEl = slotKey === "A" ? statusAEl : statusBEl
    const slot = slots[slotKey]
    if (!slot.payload) {
      statusEl.textContent = `Aucun journal ${slotKey} sélectionné (glisser-déposer un .bin ici).`
      statusEl.classList.remove("error")
      return
    }
    const { fileName, profileName, flightDurationSeconds, flightMode } = slot.payload
    statusEl.classList.remove("error")
    statusEl.textContent = `${fileName} • ${profileName} • ${formatDuration(flightDurationSeconds)} (${flightMode === "vertical-only" ? "Vertical seul" : "Transition FW"})`
  }

  function resetComparisonUi() {
    lastComparison = null
    state.lastComparison = null
    swapBtn.disabled = !(slots.A.payload || slots.B.payload)
    exportCsvBtn.disabled = true
    exportJsonBtn.disabled = true
    chartCardEl.hidden = true

    kpiDurationEl.textContent = "—"
    kpiDurationSubEl.textContent = "En attente"
    kpiScoreEl.textContent = "—"
    kpiScoreSubEl.textContent = "—"
    kpiAlertsEl.textContent = "—"
    kpiAlertsSubEl.textContent = "—"
    kpiTrendsEl.textContent = "—"
    kpiTrendsSubEl.textContent = "—"
    kpiParamsEl.textContent = "—"
    kpiParamsSubEl.textContent = "—"

    metricRowsEl.replaceChildren()
    const emptyMetricTr = document.createElement("tr")
    const emptyMetricTd = document.createElement("td")
    emptyMetricTd.colSpan = 6
    emptyMetricTd.className = "empty-state"
    emptyMetricTd.textContent = "Sélectionnez les deux journaux .bin pour comparer les métriques."
    emptyMetricTr.append(emptyMetricTd)
    metricRowsEl.append(emptyMetricTr)

    paramRowsEl.replaceChildren()
    const emptyParamTr = document.createElement("tr")
    const emptyParamTd = document.createElement("td")
    emptyParamTd.colSpan = 5
    emptyParamTd.className = "empty-state"
    emptyParamTd.textContent = "Sélectionnez les deux journaux .bin pour comparer leurs paramètres."
    emptyParamTr.append(emptyParamTd)
    paramRowsEl.append(emptyParamTr)
    paramSummaryEl.textContent = ""
  }

  function renderComparisonChart(comparison) {
    if (!window.Plotly || !chartContainerEl || comparison.sections.length === 0) {
      chartCardEl.hidden = true
      return
    }
    chartCardEl.hidden = false
    const isLight = document.documentElement.dataset.theme === "light"
    const labels = comparison.sections.map((section) => section.sectionLabel)

    const traces = [
      {
        type: "bar",
        name: "Régressions (A → B)",
        x: labels,
        y: comparison.sections.map((section) => section.regressions),
        marker: { color: "#ef4444" }
      },
      {
        type: "bar",
        name: "Améliorations (A → B)",
        x: labels,
        y: comparison.sections.map((section) => section.improvements),
        marker: { color: "#10b981" }
      },
      {
        type: "bar",
        name: "Alertes Vol A",
        x: labels,
        y: comparison.sections.map((section) => section.alertA),
        marker: { color: isLight ? "#94a3b8" : "#64748b" }
      },
      {
        type: "bar",
        name: "Alertes Vol B",
        x: labels,
        y: comparison.sections.map((section) => section.alertB),
        marker: { color: "#f59e0b" }
      }
    ]

    window.Plotly.newPlot(
      chartContainerEl,
      traces,
      {
        barmode: "group",
        paper_bgcolor: "rgba(0,0,0,0)",
        plot_bgcolor: "rgba(0,0,0,0)",
        font: { color: isLight ? "#1e293b" : "#d8e3ec", size: 11 },
        margin: { t: 24, r: 20, b: 64, l: 42 },
        xaxis: {
          gridcolor: isLight ? "#e2e8f0" : "rgba(148,163,184,0.14)",
          tickangle: -20
        },
        yaxis: {
          title: "Nombre de métriques",
          dtick: 1,
          gridcolor: isLight ? "#e2e8f0" : "rgba(148,163,184,0.14)"
        },
        legend: { orientation: "h", y: 1.15 }
      },
      { responsive: true, displaylogo: false }
    )
  }

  function renderMetricDiffRows(comparison) {
    const selectedSection = sectionFilterEl.value
    const trendFilter = trendFilterEl.value
    const search = searchInputEl.value.trim().toLowerCase()

    const filtered = comparison.metrics.filter((row) => {
      if (selectedSection && row.section !== selectedSection) return false
      if (trendFilter === "diff" && row.trend === "SAME") return false
      if (trendFilter === "regressions" && row.trend !== "REGRESSION" && row.statusB !== "ALERT") return false
      if (trendFilter === "improved" && row.trend !== "IMPROVED") return false
      if (search) {
        const haystack = `${row.sectionLabel} ${row.label} ${row.metric} ${row.amKey}`.toLowerCase()
        if (!haystack.includes(search)) return false
      }
      return true
    })

    metricRowsEl.replaceChildren()
    if (filtered.length === 0) {
      const tr = document.createElement("tr")
      const td = document.createElement("td")
      td.colSpan = 6
      td.className = "empty-state"
      td.textContent = "Aucune métrique ne correspond aux filtres sélectionnés."
      tr.append(td)
      metricRowsEl.append(tr)
      return
    }

    for (const row of filtered) {
      const tr = document.createElement("tr")

      const tdSection = document.createElement("td")
      tdSection.textContent = row.sectionLabel

      const tdMetric = document.createElement("td")
      const titleStrong = document.createElement("strong")
      titleStrong.textContent = row.label
      tdMetric.append(titleStrong)
      if (row.amKey) {
        const code = document.createElement("small")
        code.className = "muted-text"
        code.style.display = "block"
        code.textContent = row.amKey
        tdMetric.append(code)
      }

      const tdA = document.createElement("td")
      tdA.className = "metric-val-cell"
      const valAText = document.createElement("span")
      valAText.textContent = row.valueA === null
        ? "—"
        : `${formatNumber(row.valueA, row.decimals)}${row.unit ? ` ${row.unit}` : ""}`
      tdA.append(valAText, " ", buildStatusBadge(row.statusA))

      const tdB = document.createElement("td")
      tdB.className = "metric-val-cell"
      const valBText = document.createElement("span")
      valBText.textContent = row.valueB === null
        ? "—"
        : `${formatNumber(row.valueB, row.decimals)}${row.unit ? ` ${row.unit}` : ""}`
      tdB.append(valBText, " ", buildStatusBadge(row.statusB))

      const tdDelta = document.createElement("td")
      tdDelta.className = "delta-cell"
      if (row.trend === "REGRESSION") tdDelta.classList.add("delta-regression")
      else if (row.trend === "IMPROVED") tdDelta.classList.add("delta-improved")
      if (row.delta === null) {
        tdDelta.textContent = "—"
      } else {
        const pct = row.deltaPercent !== null
          ? ` (${row.deltaPercent > 0 ? "+" : ""}${formatNumber(row.deltaPercent, 1)} %)`
          : ""
        tdDelta.textContent = `${formatSignedNumber(row.delta, row.decimals, row.unit)}${pct}`
      }

      const tdTrend = document.createElement("td")
      tdTrend.append(buildStatusBadge(row.trend, TREND_LABELS[row.trend] ?? row.trend))

      tr.append(tdSection, tdMetric, tdA, tdB, tdDelta, tdTrend)
      metricRowsEl.append(tr)
    }
  }

  function renderParameterDiffRows(comparison) {
    const onlyDiff = paramOnlyDiffCheck.checked
    const ignoreExcluded = paramIgnoreExcludedCheck.checked
    const search = paramSearchInputEl.value.trim().toLowerCase()

    const filtered = comparison.parameters.filter((row) => {
      if (ignoreExcluded && row.excluded) return false
      if (onlyDiff && row.status === "SAME") return false
      if (search && !row.name.toLowerCase().includes(search)) return false
      return true
    })

    const { paramsChanged, paramsAddedInB, paramsRemovedInB, paramsExcludedChanged } = comparison.summary
    paramSummaryEl.textContent =
      `${paramsChanged} modifié(s), ${paramsAddedInB} ajouté(s) dans B, ${paramsRemovedInB} absent(s) de B` +
      (paramsExcludedChanged > 0 ? ` • ${paramsExcludedChanged} exclu(s) ignoré(s)` : "")

    paramRowsEl.replaceChildren()
    if (filtered.length === 0) {
      const tr = document.createElement("tr")
      const td = document.createElement("td")
      td.colSpan = 5
      td.className = "empty-state"
      td.textContent = "Aucune différence de paramètre détectée avec les filtres actifs."
      tr.append(td)
      paramRowsEl.append(tr)
      return
    }

    for (const row of filtered) {
      const tr = document.createElement("tr")

      const tdName = document.createElement("td")
      const code = document.createElement("code")
      code.textContent = row.name
      tdName.append(code)
      if (row.exclusionReason) {
        const note = document.createElement("small")
        note.className = "muted-text"
        note.style.marginLeft = "6px"
        note.textContent = `(${row.exclusionReason})`
        tdName.append(note)
      }

      const tdA = document.createElement("td")
      tdA.className = "metric-val-cell"
      tdA.textContent = row.valueA === null ? "—" : String(row.valueA)

      const tdB = document.createElement("td")
      tdB.className = "metric-val-cell"
      tdB.textContent = row.valueB === null ? "—" : String(row.valueB)

      const tdDelta = document.createElement("td")
      tdDelta.className = "delta-cell"
      tdDelta.textContent = row.delta === null ? "—" : formatSignedNumber(row.delta, 4)

      const tdStatus = document.createElement("td")
      tdStatus.append(buildStatusBadge(row.status, PARAM_STATUS_LABELS[row.status] ?? row.status))

      tr.append(tdName, tdA, tdB, tdDelta, tdStatus)
      paramRowsEl.append(tr)
    }
  }

  function renderComparison() {
    if (!slots.A.payload || !slots.B.payload) {
      resetComparisonUi()
      return
    }

    const metricsObj = Object.fromEntries(
      state.store.getMetrics().metrics.map((metric) => [metric.id, metric])
    )
    const comparison = compareFlights(slots.A.payload, slots.B.payload, {
      sections: state.store.getSections().sections,
      metrics: metricsObj,
      exclusions: state.store.getExclusions()
    })
    lastComparison = comparison
    state.lastComparison = comparison

    swapBtn.disabled = false
    exportCsvBtn.disabled = false
    exportJsonBtn.disabled = false

    const prevSec = sectionFilterEl.value
    sectionFilterEl.replaceChildren()
    const allOpt = document.createElement("option")
    allOpt.value = ""
    allOpt.textContent = "Toutes les sections"
    sectionFilterEl.append(allOpt)
    for (const sec of comparison.sections) {
      const opt = document.createElement("option")
      opt.value = sec.section
      opt.textContent = `${sec.sectionLabel} (${sec.changed} écart(s))`
      sectionFilterEl.append(opt)
    }
    sectionFilterEl.value = comparison.sections.some((s) => s.section === prevSec) ? prevSec : ""

    const { summary } = comparison
    kpiDurationEl.textContent = `${formatDuration(summary.durationA)} → ${formatDuration(summary.durationB)}`
    kpiDurationSubEl.textContent = summary.durationDelta === null
      ? "—"
      : `Delta ${formatDuration(summary.durationDelta)}`

    kpiScoreEl.textContent = `${summary.scoreA ?? "—"}% → ${summary.scoreB ?? "—"}%`
    const scoreDelta = summary.scoreA !== null && summary.scoreB !== null ? summary.scoreB - summary.scoreA : null
    kpiScoreSubEl.textContent = scoreDelta === null ? "—" : `Delta ${scoreDelta > 0 ? "+" : ""}${scoreDelta} pts`

    kpiAlertsEl.textContent = `${summary.alertA} → ${summary.alertB} ALERT`
    kpiAlertsSubEl.textContent = `WARN : ${summary.warnA} → ${summary.warnB}`

    kpiTrendsEl.textContent = `${summary.regressions} rég. / ${summary.improvements} amél.`
    kpiTrendsSubEl.textContent = `${summary.metricsChanged} modifiée(s), ${summary.metricsSame} identique(s)`

    const totalParamDiff = summary.paramsChanged + summary.paramsAddedInB + summary.paramsRemovedInB
    kpiParamsEl.textContent = String(totalParamDiff)
    kpiParamsSubEl.textContent = `${summary.paramsChanged} modifiés, +${summary.paramsAddedInB} / -${summary.paramsRemovedInB}`

    setGlobalStatus(
      `Comparatif prêt : ${comparison.flightA.fileName} vs ${comparison.flightB.fileName} — ` +
      `${summary.regressions} régression(s), ${summary.improvements} amélioration(s), ${totalParamDiff} paramètre(s) modifié(s).`
    )

    renderComparisonChart(comparison)
    renderMetricDiffRows(comparison)
    renderParameterDiffRows(comparison)
  }

  async function analyzeFileForSlot(slotKey, file) {
    if (busy) {
      showToast("Une analyse comparative est déjà en cours.", true)
      return
    }
    if (!file.name.toLowerCase().endsWith(".bin")) {
      showToast("Le comparateur accepte uniquement les journaux .bin.", true)
      return
    }

    const selectEl = slotKey === "A" ? profileSelectA : profileSelectB
    const statusEl = slotKey === "A" ? statusAEl : statusBEl
    const profileId = selectEl.value || state.activeProfileId
    if (!state.store.hasProfile(profileId)) {
      showToast("Profil sélectionné introuvable.", true)
      return
    }

    busy = true
    updateAnalyseButtons()
    statusEl.classList.remove("error")
    statusEl.textContent = `Décodage et analyse de ${file.name}…`
    setGlobalStatus(`Analyse du Vol ${slotKey} (${file.name})…`)

    try {
      const worker = getWorker()
      const bytes = await file.arrayBuffer()
      const parsed = await worker.parseOwned(file.name, bytes)

      let chosenProfile = state.store.getProfile(profileId)
      const suggestion = suggestProfileForLog(parsed.parameters, state.store.listProfiles())
      if (suggestion && suggestion.profileId !== chosenProfile.id && suggestion.scoreDiff > 0) {
        chosenProfile = state.store.getProfile(suggestion.profileId)
        selectEl.value = chosenProfile.id
        showToast(`Profil Vol ${slotKey} ajusté automatiquement : ${chosenProfile.name}.`)
      }

      const analysis = await worker.analyze({
        profile: chosenProfile,
        sections: state.store.getSections(),
        metrics: state.store.getMetrics(),
        parameterExclusions: state.store.getExclusions()
      })

      slots[slotKey] = {
        file,
        payload: createFlightPayload(file.name, chosenProfile, parsed, analysis)
      }
      updateSlotStatus(slotKey)
      renderComparison()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      statusEl.textContent = message
      statusEl.classList.add("error")
      setGlobalStatus(`Échec sur le Vol ${slotKey} : ${message}`, true)
    } finally {
      busy = false
      updateAnalyseButtons()
    }
  }

  function loadFromCurrentAnalyse(slotKey) {
    if (!state.lastParsedLog || !state.lastAnalysis) {
      showToast("Aucune analyse disponible dans l’onglet Analyse.", true)
      return
    }
    const profileId = state.lastAnalysisProfileId || state.activeProfileId
    const profile = state.store.getProfile(profileId)
    const selectEl = slotKey === "A" ? profileSelectA : profileSelectB
    selectEl.value = profile.id
    slots[slotKey] = {
      file: null,
      payload: createFlightPayload(
        state.lastParsedLog.fileName,
        profile,
        state.lastParsedLog,
        state.lastAnalysis
      )
    }
    updateSlotStatus(slotKey)
    renderComparison()
  }

  function bindSlotDrop(slotEl, slotKey, inputEl) {
    slotEl.addEventListener("dragover", (event) => {
      event.preventDefault()
      slotEl.classList.add("dragover")
    })
    slotEl.addEventListener("dragleave", () => slotEl.classList.remove("dragover"))
    slotEl.addEventListener("drop", async (event) => {
      event.preventDefault()
      slotEl.classList.remove("dragover")
      const file = event.dataTransfer?.files?.[0]
      if (file) await analyzeFileForSlot(slotKey, file)
    })
    inputEl.addEventListener("change", async () => {
      const file = inputEl.files?.[0]
      inputEl.value = ""
      if (file) await analyzeFileForSlot(slotKey, file)
    })
  }

  bindSlotDrop(slotAEl, "A", fileInputA)
  bindSlotDrop(slotBEl, "B", fileInputB)
  chooseBtnA.addEventListener("click", () => fileInputA.click())
  chooseBtnB.addEventListener("click", () => fileInputB.click())
  fromAnalyseBtnA.addEventListener("click", () => loadFromCurrentAnalyse("A"))
  fromAnalyseBtnB.addEventListener("click", () => loadFromCurrentAnalyse("B"))

  profileSelectA.addEventListener("change", () => {
    if (slots.A.file) void analyzeFileForSlot("A", slots.A.file)
    else if (slots.A.payload) {
      profileSelectA.value = slots.A.payload.profileId
      showToast("Vol A chargé depuis Analyse : importez le .bin dans ce slot pour recalculer avec un autre profil.")
    }
  })
  profileSelectB.addEventListener("change", () => {
    if (slots.B.file) void analyzeFileForSlot("B", slots.B.file)
    else if (slots.B.payload) {
      profileSelectB.value = slots.B.payload.profileId
      showToast("Vol B chargé depuis Analyse : importez le .bin dans ce slot pour recalculer avec un autre profil.")
    }
  })

  swapBtn.addEventListener("click", () => {
    const prevA = slots.A
    const prevB = slots.B
    slots.A = prevB
    slots.B = prevA
    const profA = profileSelectA.value
    profileSelectA.value = profileSelectB.value
    profileSelectB.value = profA
    updateSlotStatus("A")
    updateSlotStatus("B")
    renderComparison()
  })

  exportCsvBtn.addEventListener("click", () => {
    if (!lastComparison) return
    const stemA = lastComparison.flightA.fileName.replace(/\.bin$/i, "")
    const stemB = lastComparison.flightB.fileName.replace(/\.bin$/i, "")
    downloadTextFile(
      `compare_${stemA}_vs_${stemB}.csv`,
      serializeFlightComparisonCsv(lastComparison),
      "text/csv;charset=utf-8"
    )
  })

  exportJsonBtn.addEventListener("click", () => {
    if (!lastComparison) return
    const stemA = lastComparison.flightA.fileName.replace(/\.bin$/i, "")
    const stemB = lastComparison.flightB.fileName.replace(/\.bin$/i, "")
    downloadTextFile(
      `compare_${stemA}_vs_${stemB}.json`,
      serializeFlightComparisonJson(lastComparison),
      "application/json;charset=utf-8"
    )
  })

  for (const el of [sectionFilterEl, trendFilterEl, searchInputEl]) {
    el.addEventListener("input", () => {
      if (lastComparison) renderMetricDiffRows(lastComparison)
    })
    el.addEventListener("change", () => {
      if (lastComparison) renderMetricDiffRows(lastComparison)
    })
  }

  for (const el of [paramOnlyDiffCheck, paramIgnoreExcludedCheck, paramSearchInputEl]) {
    el.addEventListener("input", () => {
      if (lastComparison) renderParameterDiffRows(lastComparison)
    })
    el.addEventListener("change", () => {
      if (lastComparison) renderParameterDiffRows(lastComparison)
    })
  }

  window.addEventListener("fastlog:theme-change", () => {
    if (lastComparison) renderComparisonChart(lastComparison)
  })

  state.onChange(() => {
    populateProfiles()
    if (slots.A.payload && slots.B.payload) renderComparison()
  })

  populateProfiles()
  resetComparisonUi()

  return {
    dispose() {
      compareWorker?.dispose()
      compareWorker = null
    }
  }
}
