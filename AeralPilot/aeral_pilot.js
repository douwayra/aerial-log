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

    let activeTool = "hardware"
    let selectedFile = null
    let fileVersion = 0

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
            }, window.location.origin)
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
        if (selectedFile) sendFile(toolId, false)
    }

    for (const [toolId, tool] of Object.entries(tools)) {
        tool.tab.addEventListener("click", () => activateTool(toolId))
        tool.frame.addEventListener("load", () => {
            if (selectedFile && activeTool === toolId) sendFile(toolId, false)
        })
    }

    document.getElementById("choose-file").addEventListener("click", () => fileInput.click())
    analyzeButton.addEventListener("click", () => sendFile(activeTool, true))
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
        if (selectedFile) sendFile(activeTool, false)
        else setStatus("Prêt pour une analyse", false)
    })

    window.addEventListener("message", (event) => {
        if (event.origin !== window.location.origin) return
        const tool = Object.values(tools).find((candidate) => candidate.frame.contentWindow === event.source)
        if (!tool || event.data?.type !== "AERAL_PILOT_FILE_ACCEPTED") return
        tool.status.textContent = "Fichier reçu"
        setStatus(`${event.data.name} reçu par ${tool.name}.`, false)
    })

    activateTool("hardware")
})()
