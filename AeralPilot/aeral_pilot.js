(() => {
    const tools = {
        hardware: {
            frame: document.getElementById("frame-hardware"),
            panel: document.getElementById("panel-hardware"),
            tab: document.getElementById("tab-hardware"),
            status: document.getElementById("status-hardware"),
            name: "Hardware Report",
            detail: "Analyse matérielle et conformité",
            description: "Inventaire matériel, paramètres et conformité."
        },
        fastlog: {
            frame: document.getElementById("frame-fastlog"),
            panel: document.getElementById("panel-fastlog"),
            tab: document.getElementById("tab-fastlog"),
            status: document.getElementById("status-fastlog"),
            name: "FastLog",
            detail: "Analyse des journaux de vol",
            description: "Lecture des vols et comparaison aux profils de drone."
        }
    }
    const fileInput = document.getElementById("shared-file")
    const fileName = document.getElementById("file-name")
    const fileSize = document.getElementById("file-size")
    const appStatus = document.getElementById("app-status")
    const analyzeButton = document.getElementById("analyze-file")
    const reportButton = document.getElementById("export-report")

    let activeTool = "hardware"
    let selectedFile = null
    let fileVersion = 0
    let reportInProgress = false
    const maxReportCharts = 16
    const maxReportTables = 40
    const maxReportTableRows = 100
    const maxReportTableColumns = 8
    const maxReportCellChars = 500

    function setStatus(message, isError) {
        appStatus.textContent = message
        appStatus.classList.toggle("error", Boolean(isError))
    }

    function formatFileSize(bytes) {
        if (bytes < 1024) return `${bytes} o`
        if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} Ko`
        if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} Mo`
        return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} Go`
    }

    function updateReportButton() {
        const fastLogNeedsBin = activeTool === "fastlog" &&
            selectedFile &&
            !selectedFile.name.toLowerCase().endsWith(".bin")
        reportButton.disabled = reportInProgress || selectedFile === null || Boolean(fastLogNeedsBin)
    }

    async function sendFile(toolId, force) {
        const tool = tools[toolId]
        if (!selectedFile) return
        if (toolId === "fastlog" && !selectedFile.name.toLowerCase().endsWith(".bin")) {
            tool.status.textContent = "Journal .bin requis"
            setStatus("FastLog analyse les journaux .bin. Pour charger un .param comme profil, utilisez « Importer un .param » dans ses profils de référence.", false)
            return
        }
        if (!tool.frame.contentWindow || tool.frame.contentDocument.readyState !== "complete") {
            setStatus(`Chargement de ${tool.name}…`, false)
            return
        }
        if (!force && tool.frame.dataset.fileVersion === String(fileVersion)) return

        const version = fileVersion
        try {
            const bytes = await selectedFile.arrayBuffer()
            if (version !== fileVersion || activeTool !== toolId) return
            tool.frame.dataset.fileVersion = String(version)
            tool.status.textContent = "Analyse en cours"
            setStatus(`Fichier transmis à ${tool.name} pour analyse.`, false)
            tool.frame.contentWindow.postMessage({
                type: "AERAL_PILOT_LOAD_FILE",
                name: selectedFile.name,
                mimeType: selectedFile.type,
                bytes
            }, window.location.origin, [bytes])
        } catch (error) {
            tool.frame.dataset.fileVersion = ""
            tool.status.textContent = "Erreur"
            setStatus(`Impossible de charger le fichier : ${error.message}`, true)
        }
    }

    function activateTool(toolId) {
        activeTool = toolId
        document.querySelector(".dashboard-shell").classList.toggle("fastlog-active", toolId === "fastlog")
        for (const [id, tool] of Object.entries(tools)) {
            const active = id === toolId
            tool.tab.classList.toggle("active", active)
            tool.tab.setAttribute("aria-selected", String(active))
            tool.panel.hidden = !active
        }
        const tool = tools[toolId]
        document.getElementById("active-breadcrumb").textContent = tool.name
        document.getElementById("active-tool-name").textContent = tool.name
        document.getElementById("active-tool-detail").textContent = tool.detail
        document.getElementById("workspace-title").textContent = tool.name
        document.getElementById("workspace-description").textContent = tool.description
        analyzeButton.disabled = selectedFile === null
        updateReportButton()
        if (selectedFile) sendFile(toolId, false)
    }

    function reportText(root) {
        if (!root) return ""
        return (root.innerText || root.textContent || "")
            .replace(/\u00a0/g, " ")
            .split(/\n+/)
            .map((line) => line.trim())
            .filter(Boolean)
            .join("\n")
            .slice(0, 12000)
    }

    function isExplicitlyHidden(element, root) {
        for (let current = element; current; current = current.parentElement) {
            if (current.hidden) return true
            if (current === root) break
        }
        return false
    }

    function tableCellText(cell) {
        const content = cell.cloneNode(true)
        content.querySelectorAll("button, input, select, script, style").forEach((item) => item.remove())
        return (content.textContent || "")
            .replace(/\u00a0/g, " ")
            .replace(/\s+/g, " ")
            .trim()
    }

    function extractReportSections(root, defaultTitle, tableState) {
        if (!root) return []
        const sections = []
        let current = { title: defaultTitle, text: "", tables: [] }
        const flush = () => {
            if (current.text || current.tables.length) sections.push(current)
        }
        const appendText = (value) => {
            const text = reportText({ textContent: value })
            if (!text) return
            const separator = current.text ? "\n" : ""
            const remaining = Math.max(0, 12000 - current.text.length - separator.length)
            const accepted = text.slice(0, remaining)
            if (accepted) current.text += separator + accepted
        }
        const elements = root.querySelectorAll("h1, h2, h3, h4, p, li, pre, summary, div, table")

        for (const element of elements) {
            if (element.closest("table") && element.tagName !== "TABLE") continue
            if (element.closest(".js-plotly-plot")) continue
            if (isExplicitlyHidden(element, root)) continue

            if (/^H[1-4]$/.test(element.tagName)) {
                const heading = reportText(element)
                if (!heading) continue
                flush()
                current = { title: heading, text: "", tables: [] }
                continue
            }

            if (element.tagName === "TABLE") {
                if (tableState.count >= maxReportTables) {
                    appendText("D’autres tableaux ont été omis pour limiter la taille du rapport.")
                    continue
                }
                const sourceRows = Array.from(element.rows).filter((row) => !row.hidden)
                const firstRow = sourceRows[0]
                const hasHeader = Boolean(
                    firstRow &&
                    firstRow.cells.length &&
                    Array.from(firstRow.cells).every((cell) => cell.tagName === "TH")
                )
                const columnCount = Math.max(
                    0,
                    ...sourceRows.map((row) => row.cells.length)
                )
                const omittedColumns = columnCount > maxReportTableColumns
                const headers = hasHeader
                    ? Array.from(firstRow.cells).slice(0, maxReportTableColumns).map(tableCellText)
                    : []
                const dataRows = hasHeader ? sourceRows.slice(1) : sourceRows
                const omittedRows = Math.max(0, dataRows.length - maxReportTableRows)
                const rows = dataRows.slice(0, maxReportTableRows).map((row) =>
                    Array.from(row.cells).slice(0, maxReportTableColumns).map((cell) =>
                        tableCellText(cell).slice(0, maxReportCellChars)
                    )
                ).filter((row) => row.some(Boolean))
                if (!headers.length && !rows.length) continue
                const caption = element.caption ? reportText(element.caption) : ""
                current.tables.push({
                    title: caption.slice(0, 100),
                    headers,
                    rows
                })
                tableState.count++
                if (omittedRows || omittedColumns) {
                    const notes = []
                    if (omittedRows) notes.push(`${omittedRows} lignes de tableau omises`)
                    if (omittedColumns) notes.push("colonnes supplémentaires omises")
                    appendText(notes.join(" ; ") + ".")
                }
                continue
            }

            if (element.tagName === "DIV" && element.querySelector(
                "div, h1, h2, h3, h4, p, li, pre, summary, table, ul, ol, details, .js-plotly-plot"
            )) continue
            if (element.tagName === "P" && element.querySelector("table, ul, ol, div")) continue
            appendText(element.innerText || element.textContent || "")
        }
        flush()
        return sections
    }

    function getReportSections(frame, toolId) {
        const doc = frame.contentDocument
        if (!doc) throw new Error("Le module d’analyse n’est pas encore prêt.")
        const tableState = { count: 0 }
        let sections

        if (toolId === "hardware") {
            sections = [
                ...extractReportSections(
                    doc.getElementById("compliance-summary"),
                    "Synthèse de conformité",
                    tableState
                ),
                ...extractReportSections(
                    doc.getElementById("legacy-report"),
                    "Résultats matériels",
                    tableState
                )
            ]
        } else {
            const reportProvider = frame.contentWindow.FastLogReportProvider
            const structuredSections = reportProvider && typeof reportProvider.buildSections === "function"
                ? reportProvider.buildSections()
                : null
            if (Array.isArray(structuredSections) && structuredSections.length > 0) {
                return structuredSections
            }

            sections = extractReportSections(
                doc.querySelector(".fastlog-report"),
                "Analyse du vol",
                tableState
            )
            const manager = frame.contentWindow.FastLogProfileManager
            const profile = manager && manager.getActiveProfile()
            if (profile) {
                const profileParams = Object.entries(profile.params || {})
                const hasProfileTable = profileParams.length > 0 && tableState.count < maxReportTables
                if (hasProfileTable) tableState.count++
                const profileNotes = []
                if (profileParams.length > maxReportTableRows) {
                    profileNotes.push(`${profileParams.length - maxReportTableRows} paramètres du profil omis`)
                }
                if (profileParams.length && !hasProfileTable) {
                    profileNotes.push("Le tableau des paramètres du profil a été omis pour limiter la taille du rapport")
                }
                sections.unshift({
                    title: "Profil de référence",
                    text: [
                        `${profile.name}\n${profileParams.length} paramètres de référence`,
                        ...profileNotes
                    ].join("\n"),
                    tables: hasProfileTable
                        ? [{
                            title: "Paramètres du profil",
                            headers: ["Paramètre", "Valeur(s)"],
                            rows: profileParams.slice(0, maxReportTableRows).map(([name, value]) => [
                                String(name).slice(0, maxReportCellChars),
                                (Array.isArray(value) ? value.join(", ") : String(value))
                                    .slice(0, maxReportCellChars)
                            ])
                        }]
                        : []
                })
            }
        }

        return sections
    }

    async function getReportCharts(frame, toolId) {
        const doc = frame.contentDocument
        if (!doc) throw new Error("Le module d’analyse n’est pas encore prêt.")
        const root = toolId === "hardware"
            ? doc.getElementById("legacy-report")
            : (doc.querySelector(".tab-panel.active") || doc.querySelector(".fastlog-report"))
        const plotly = frame.contentWindow.Plotly
        if (!root || !plotly || typeof plotly.toImage !== "function") {
            return { charts: [], omitted: 0 }
        }

        const charts = []
        let omitted = 0
        const plots = Array.from(root.querySelectorAll(".js-plotly-plot"))
        for (const plot of plots) {
            const bounds = plot.getBoundingClientRect()
            if (bounds.width === 0 || bounds.height === 0) continue
            if (charts.length >= maxReportCharts) {
                omitted++
                continue
            }
            const plotTitle = plot.querySelector(".gtitle")?.textContent?.trim()
            const title = String(
                plotTitle ||
                plot._fullLayout?.title?.text ||
                plot.id?.replace(/[_-]+/g, " ") ||
                `Graphique ${charts.length + 1}`
            )
            const dataUrl = await plotly.toImage(plot, {
                format: "jpeg",
                width: 900,
                height: 450,
                scale: 1
            })
            const base64 = dataUrl.slice(dataUrl.indexOf(",") + 1)
            const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0
            const imageBytes = Math.floor(base64.length * 3 / 4) - padding
            if (imageBytes > 700_000) {
                omitted++
                continue
            }
            charts.push({ title, dataUrl })
        }
        return { charts, omitted }
    }

    async function getLogoDataUrl() {
        const response = await fetch("/images/aeriallog-logo.png", { cache: "force-cache" })
        if (!response.ok) throw new Error("Impossible de charger le logo Aerial Log.")
        const blob = await response.blob()
        return new Promise((resolve, reject) => {
            const reader = new FileReader()
            reader.onload = () => {
                if (typeof reader.result !== "string") {
                    reject(new Error("Impossible de préparer le logo du rapport."))
                    return
                }
                resolve(reader.result)
            }
            reader.onerror = () => reject(new Error("Impossible de préparer le logo du rapport."))
            reader.readAsDataURL(blob)
        })
    }

    async function exportReport() {
        if (reportButton.disabled || !selectedFile) return
        const toolId = activeTool
        const version = fileVersion
        reportInProgress = true
        reportButton.textContent = "Création du PDF…"
        updateReportButton()
        setStatus("Préparation du rapport PDF…", false)

        try {
            const sections = getReportSections(tools[toolId].frame, toolId)
            const chartResult = await getReportCharts(tools[toolId].frame, toolId)
            if (version !== fileVersion) {
                throw new Error("Le fichier a changé pendant la préparation du rapport.")
            }

            const manager = toolId === "fastlog"
                ? tools[toolId].frame.contentWindow.FastLogProfileManager
                : null
            const profile = manager && manager.getActiveProfile()
            const payload = {
                module: toolId,
                fileName: selectedFile.name,
                profileName: profile ? profile.name : "",
                sections,
                charts: chartResult.charts,
                logoDataUrl: await getLogoDataUrl()
            }
            const maxPayloadBytes = 3.5 * 1024 * 1024
            let requestBody = JSON.stringify(payload)
            let omittedCharts = chartResult.omitted
            while (new Blob([requestBody]).size > maxPayloadBytes && payload.charts.length) {
                payload.charts.pop()
                omittedCharts++
                requestBody = JSON.stringify(payload)
            }
            if (new Blob([requestBody]).size > maxPayloadBytes) {
                throw new Error("Les résultats du rapport dépassent la limite d’envoi autorisée.")
            }

            setStatus("Envoi du résumé et des graphiques pour générer le PDF…", false)
            const response = await fetch("/api/report", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: requestBody
            })
            if (!response.ok) {
                const responseText = await response.text()
                let message = responseText
                try {
                    const errorBody = JSON.parse(responseText)
                    if (typeof errorBody.error === "string") message = errorBody.error
                } catch {
                    message = responseText
                }
                throw new Error(message || `Erreur serveur (${response.status}).`)
            }

            const pdf = await response.blob()
            if (pdf.type !== "application/pdf") {
                throw new Error("Le serveur n’a pas renvoyé un fichier PDF valide.")
            }
            const url = URL.createObjectURL(pdf)
            const link = document.createElement("a")
            const safeBaseName = selectedFile.name.replace(/\.[^.]+$/, "").replace(/[<>:"/\\|?*]/g, "_")
            link.href = url
            link.download = `${safeBaseName}_${toolId}_rapport.pdf`
            link.click()
            setTimeout(() => URL.revokeObjectURL(url), 1000)
            const note = omittedCharts ? ` (${omittedCharts} graphique(s) retiré(s) pour respecter la limite)` : ""
            setStatus(`Rapport PDF téléchargé${note}.`, false)
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error)
            setStatus(`Impossible de créer le rapport PDF : ${message}`, true)
        } finally {
            reportInProgress = false
            reportButton.textContent = "Exporter le rapport PDF"
            updateReportButton()
        }
    }

    for (const [toolId, tool] of Object.entries(tools)) {
        tool.tab.addEventListener("click", () => activateTool(toolId))
        tool.frame.addEventListener("load", () => {
            if (selectedFile && activeTool === toolId) sendFile(toolId, false)
        })
    }

    document.getElementById("choose-file").addEventListener("click", () => fileInput.click())
    analyzeButton.addEventListener("click", () => sendFile(activeTool, true))
    reportButton.addEventListener("click", exportReport)
    fileInput.addEventListener("change", () => {
        selectedFile = fileInput.files[0] || null
        fileVersion++
        for (const tool of Object.values(tools)) {
            tool.frame.dataset.fileVersion = ""
            tool.status.textContent = selectedFile ? "En attente" : "Prêt"
        }
        fileName.textContent = selectedFile ? selectedFile.name : "Aucun fichier chargé"
        fileSize.textContent = selectedFile
            ? `${formatFileSize(selectedFile.size)} · Fichier local`
            : "Formats : .bin, .param, .parm"
        analyzeButton.disabled = selectedFile === null
        updateReportButton()
        if (selectedFile) sendFile(activeTool, false)
        else setStatus("Prêt pour une analyse", false)
    })

    window.addEventListener("message", (event) => {
        if (event.origin !== window.location.origin) return
        const tool = Object.values(tools).find((candidate) => candidate.frame.contentWindow === event.source)
        if (!tool) return
        if (event.data?.type === "AERAL_PILOT_FILE_ACCEPTED") {
            tool.status.textContent = "Analyse terminée"
            setStatus(`Analyse terminée pour ${event.data.name} dans ${tool.name}.`, false)
        } else if (event.data?.type === "AERAL_PILOT_FILE_ERROR") {
            tool.status.textContent = "Erreur"
            setStatus(`Échec de l’analyse ${tool.name} : ${event.data.error}`, true)
        }
    })

    activateTool("hardware")

    if (
        "serviceWorker" in navigator &&
        (window.location.protocol === "https:" || window.location.hostname === "localhost") &&
        !window.fastlogDesktop?.isElectron
    ) {
        navigator.serviceWorker.register("/sw.js").catch(() => {})
    }
})()
