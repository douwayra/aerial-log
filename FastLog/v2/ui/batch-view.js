import { processBatchEntries } from "../dist/batch/batch-processor.js"
import {
  buildFlightAuthorizationReport,
  renderFlightAuthorizationHtml
} from "../dist/batch/flight-authorization.js"
import {
  FASTLOG_VERSION,
  downloadTextFile,
  getDesktopBridge,
  showToast,
  statusClass
} from "./state.js"

export function setupBatchView(state, workerClient) {
  const folderInput = document.getElementById("batch-folder-input")
  const chooseFolderBtn = document.getElementById("batch-choose-folder")
  const folderSummary = document.getElementById("batch-folder-summary")
  const profileSelect = document.getElementById("batch-profile-select")
  const sinceDateInput = document.getElementById("batch-since-date")
  const skipExistingCheck = document.getElementById("batch-skip-existing")
  const runBtn = document.getElementById("batch-run-btn")
  const progressWrap = document.getElementById("batch-progress-wrap")
  const progressBar = document.getElementById("batch-progress-bar")
  const statusEl = document.getElementById("batch-status")
  const reportSummaryEl = document.getElementById("batch-report-summary")
  const reportRowsEl = document.getElementById("batch-report-rows")

  const authChooseAmBtn = document.getElementById("auth-choose-am")
  const authAmInput = document.getElementById("auth-am-files")
  const authGenBtn = document.getElementById("auth-generate-btn")
  const authOpenBtn = document.getElementById("auth-open-btn")
  const authDownloadBtn = document.getElementById("auth-download-btn")
  const authDrones = document.getElementById("auth-drones")
  const authPilot = document.getElementById("auth-pilot")
  const authContact = document.getElementById("auth-contact")
  const authLogs = document.getElementById("auth-logs")
  const authVideos = document.getElementById("auth-videos")
  const authTakeoff = document.getElementById("auth-takeoff")
  const authPreview = document.getElementById("auth-preview")

  let folderFiles = []
  let desktopFolderSelection = null
  let externalAmFiles = []
  let lastAuthHtml = ""
  const desktopBridge = getDesktopBridge()

  function populateProfiles() {
    const profiles = state.store.listProfiles()
    const prev = profileSelect.value || state.activeProfileId
    profileSelect.replaceChildren()
    for (const p of profiles) {
      const opt = document.createElement("option")
      opt.value = p.id
      opt.textContent = `${p.name} (v${p.version})`
      profileSelect.append(opt)
    }
    if (state.store.hasProfile(prev)) profileSelect.value = prev
  }

  function buildBatchEntries(files) {
    const byRel = new Map()
    for (const file of files) {
      const rel = file.webkitRelativePath || file.name
      byRel.set(rel.toLowerCase(), file)
    }

    const entries = []
    for (const file of files) {
      if (!file.name.toLowerCase().endsWith(".bin")) continue
      const rel = file.webkitRelativePath || file.name
      const stem = rel.replace(/\.bin$/i, "")
      const prfFile = byRel.get(`${stem}.prf`.toLowerCase())
      const amFile = byRel.get(`${stem}.am`.toLowerCase())
      entries.push({
        relativePath: rel,
        fileName: file.name,
        lastModified: file.lastModified,
        hasPrf: Boolean(prfFile),
        hasAm: Boolean(amFile),
        readBytes: () => file.arrayBuffer(),
        readPrfText: () => (prfFile ? prfFile.text() : Promise.resolve("")),
        writeAm: async () => {}
      })
    }
    return entries
  }

  function buildDesktopBatchEntries(selection) {
    return selection.items.map((item) => {
      const stem = item.relativePath.replace(/\.bin$/i, "")
      const prfRel = `${stem}.prf`
      const amRel = `${stem}.am`
      return {
        relativePath: item.relativePath,
        fileName: item.fileName,
        lastModified: item.lastModified,
        hasPrf: item.hasPrf,
        hasAm: item.hasAm,
        readBytes: () => desktopBridge.readBatchBinary(selection.folderRoot, item.relativePath),
        readPrfText: () => item.hasPrf
          ? desktopBridge.readBatchText(selection.folderRoot, prfRel)
          : Promise.resolve(""),
        writeAm: (content) => desktopBridge.writeBatchAm(selection.folderRoot, amRel, content)
      }
    })
  }

  chooseFolderBtn.addEventListener("click", async () => {
    if (desktopBridge) {
      try {
        const selection = await desktopBridge.selectBatchFolder()
        if (!selection) return
        desktopFolderSelection = selection
        folderFiles = []
        const withPrf = selection.items.filter((i) => i.hasPrf).length
        const withAm = selection.items.filter((i) => i.hasAm).length
        folderSummary.textContent = `${selection.folderRoot} : ${selection.items.length} .bin, ${withPrf} .prf, ${withAm} .am (écriture disque directe)`
        runBtn.disabled = selection.items.length === 0
      } catch (error) {
        showToast(error instanceof Error ? error.message : String(error), true)
      }
      return
    }
    folderInput.click()
  })
  folderInput.addEventListener("change", () => {
    desktopFolderSelection = null
    folderFiles = [...(folderInput.files ?? [])]
    const bins = folderFiles.filter((f) => f.name.toLowerCase().endsWith(".bin"))
    const prfs = folderFiles.filter((f) => f.name.toLowerCase().endsWith(".prf"))
    const ams = folderFiles.filter((f) => f.name.toLowerCase().endsWith(".am"))
    folderSummary.textContent = `${folderFiles.length} fichier(s) : ${bins.length} .bin, ${prfs.length} .prf, ${ams.length} .am`
    runBtn.disabled = bins.length === 0
  })

  runBtn.addEventListener("click", async () => {
    const entries = desktopFolderSelection
      ? buildDesktopBatchEntries(desktopFolderSelection)
      : buildBatchEntries(folderFiles)
    if (entries.length === 0) return

    runBtn.disabled = true
    progressWrap.hidden = false
    progressBar.style.width = "0%"
    statusEl.textContent = `Traitement par lots de ${entries.length} fichier(s) .bin…`

    try {
      const profile = state.store.getProfile(profileSelect.value)
      const sections = state.store.getSections()
      const metrics = state.store.getMetrics()
      const exclusions = state.store.getExclusions()

      const runner = {
        async analyzeBin(fileName, bytes, prof, secs, mets) {
          await workerClient.parseOwned(fileName, bytes)
          return workerClient.analyze({
            profile: prof,
            sections: secs,
            metrics: mets,
            parameterExclusions: exclusions
          })
        }
      }

      const report = await processBatchEntries(entries, runner, {
        profile,
        sections,
        metrics,
        fastlogVersion: FASTLOG_VERSION,
        sinceDate: sinceDateInput.value || undefined,
        skipExistingAm: skipExistingCheck.checked,
        onProgress({ current, total, fileName }) {
          progressBar.style.width = `${Math.round((current / total) * 100)}%`
          statusEl.textContent = `(${current}/${total}) Analyse de ${fileName}…`
        }
      })

      state.batchAmFiles = report.generatedAmFiles.map((item) => ({
        fileName: item.relativePath.split(/[\\/]/).pop() ?? item.relativePath,
        content: item.content
      }))

      statusEl.textContent = `Lot terminé en ${(report.durationMs / 1000).toFixed(1)} s.`
      reportSummaryEl.replaceChildren()
      for (const [label, count, cls] of [
        [`Traités : ${report.processed}`, report.processed, "OK"],
        [`Sans .prf : ${report.skippedNoPrf}`, report.skippedNoPrf, "WARN"],
        [`Déjà .am : ${report.skippedExistingAm}`, report.skippedExistingAm, "NA"],
        [`Hors date : ${report.skippedByDate}`, report.skippedByDate, "NA"],
        [`Erreurs : ${report.errors}`, report.errors, "ALERT"]
      ]) {
        const pill = document.createElement("span")
        pill.className = `count-pill ${statusClass(cls)}`
        pill.textContent = label
        reportSummaryEl.append(pill)
      }

      const contentByAm = new Map(report.generatedAmFiles.map((g) => [g.relativePath, g.content]))
      reportRowsEl.replaceChildren()
      for (const item of report.items) {
        const tr = document.createElement("tr")
        const fileTd = document.createElement("td")
        fileTd.textContent = item.relativePath
        const stTd = document.createElement("td")
        const badge = document.createElement("span")
        badge.className = statusClass(
          item.status === "PROCESSED" ? "OK" : item.status === "ERROR" ? "ALERT" : "NA"
        )
        badge.textContent = item.status
        stTd.append(badge)

        const detTd = document.createElement("td")
        detTd.textContent = item.status === "PROCESSED"
          ? `${item.alertCount ?? 0} ALERT, ${item.warnCount ?? 0} WARN`
          : item.error ?? "—"

        const actTd = document.createElement("td")
        if (item.amPath && contentByAm.has(item.amPath)) {
          const dlBtn = document.createElement("button")
          dlBtn.type = "button"
          dlBtn.className = "btn btn-secondary btn-sm"
          dlBtn.textContent = "Télécharger .am"
          dlBtn.addEventListener("click", () => {
            const name = item.amPath.split(/[\\/]/).pop() ?? "result.am"
            downloadTextFile(name, contentByAm.get(item.amPath))
          })
          actTd.append(dlBtn)
        }
        tr.append(fileTd, stTd, detTd, actTd)
        reportRowsEl.append(tr)
      }
      showToast(`Lot terminé : ${report.processed} .am générés.`)
    } catch (error) {
      statusEl.textContent = error instanceof Error ? error.message : String(error)
      showToast(statusEl.textContent, true)
    } finally {
      runBtn.disabled = false
      setTimeout(() => { progressWrap.hidden = true }, 600)
    }
  })

  authChooseAmBtn.addEventListener("click", () => authAmInput.click())
  authAmInput.addEventListener("change", async () => {
    const files = [...(authAmInput.files ?? [])]
    externalAmFiles = await Promise.all(
      files.map(async (f) => ({
        fileName: f.name,
        lastModified: f.lastModified,
        content: await f.text()
      }))
    )
    showToast(`${externalAmFiles.length} fichier(s) .am chargé(s) pour la fiche d'autorisation.`)
  })

  authGenBtn.addEventListener("click", () => {
    const amSources = externalAmFiles.length > 0 ? externalAmFiles : state.batchAmFiles
    if (amSources.length === 0) {
      showToast("Exécutez d'abord un lot ou chargez des fichiers .am.", true)
      return
    }
    const profile = state.store.getProfile(profileSelect.value)
    const report = buildFlightAuthorizationReport(amSources, {
      sinceDate: sinceDateInput.value || undefined,
      criteria: profile.criteria,
      metrics: Object.fromEntries(state.store.getMetrics().metrics.map((m) => [m.id, m])),
      sections: state.store.getSections().sections
    })

    lastAuthHtml = renderFlightAuthorizationHtml(report, {
      drones: authDrones.value.trim(),
      pilotName: authPilot.value.trim(),
      pilotContact: authContact.value.trim(),
      uploadedLogs: authLogs.value.trim(),
      videosReviewed: authVideos.value.trim(),
      estimatedTakeoffTime: authTakeoff.value.trim()
    })
    authOpenBtn.disabled = false
    authDownloadBtn.disabled = false

    authPreview.replaceChildren()
    const summary = document.createElement("p")
    const strong = document.createElement("strong")
    strong.textContent = `${report.flights.length} vol(s)`
    summary.append(strong, document.createTextNode(` • TOP : ${report.top || "—"}`))
    authPreview.append(summary)
    for (const flight of report.flights) {
      const h4 = document.createElement("h4")
      h4.textContent = flight.title
      const pre = document.createElement("pre")
      const lines = [
        flight.destination ? `Destination : ${flight.destination}` : null,
        flight.flightTime ? `Flight Time : ${flight.flightTime}` : null,
        ...flight.alerts.map((a) => `${a.key}${a.thresholdText ? ` (${a.thresholdText})` : ""} : ${a.value} [ALERT]`),
        ...flight.warnings.map((w) => `${w.key}${w.thresholdText ? ` (${w.thresholdText})` : ""} : ${w.value} [WARN]`)
      ].filter(Boolean)
      pre.textContent = lines.join("\n") || "Aucune alerte."
      authPreview.append(h4, pre)
    }
  })

  authOpenBtn.addEventListener("click", () => {
    if (!lastAuthHtml) return
    const win = window.open("", "_blank")
    if (!win) {
      showToast("Pop-up bloquée : utilisez Télécharger HTML.", true)
      return
    }
    win.document.write(lastAuthHtml)
    win.document.close()
  })

  authDownloadBtn.addEventListener("click", () => {
    if (!lastAuthHtml) return
    downloadTextFile("fiche_autorisation_vol.html", lastAuthHtml, "text/html;charset=utf-8")
  })

  state.onChange(populateProfiles)
  populateProfiles()
}
