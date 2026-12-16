import React, { useEffect, useState } from "react"
import { createRoot } from "react-dom/client"

const navigation = [
    { label: "Vue d’ensemble", target: "page-title", section: "APERÇU" },
    { label: "Profil d’analyse", target: "compliance-filter-bar", section: "OUTILS" },
    { label: "Capteurs", target: "INS", section: "MATÉRIEL" },
    { label: "Compas", target: "COMPASS" },
    { label: "Baromètre", target: "BARO" },
    { label: "GPS", target: "GPS" },
    { label: "Airspeed", target: "ARSPD" },
    { label: "DroneCAN", target: "DroneCAN" }
]

function Icon({ name }) {
    const shared = {
        width: 18,
        height: 18,
        viewBox: "0 0 24 24",
        fill: "none",
        stroke: "currentColor",
        strokeWidth: 1.8,
        strokeLinecap: "round",
        strokeLinejoin: "round",
        "aria-hidden": true
    }

    if (name === "upload") {
        return <svg {...shared}><path d="M12 16V4m0 0L7 9m5-5 5 5" /><path d="M20 16.5v2A1.5 1.5 0 0 1 18.5 20h-13A1.5 1.5 0 0 1 4 18.5v-2" /></svg>
    }
    if (name === "compass") {
        return <svg {...shared}><circle cx="12" cy="12" r="9" /><path d="m15.7 8.3-2.4 5-5 2.4 2.4-5 5-2.4Z" /></svg>
    }
    if (name === "activity") {
        return <svg {...shared}><path d="M3 12h4l3-8 4 16 3-8h4" /></svg>
    }
    if (name === "settings") {
        return <svg {...shared}><circle cx="12" cy="12" r="3" /><path d="m19.4 15 .1.1 1.4 1.1-1.4 2.4-1.7-.6a8 8 0 0 1-1.4.8l-.3 1.8h-2.8l-.3-1.8a8 8 0 0 1-1.4-.8l-1.7.6-1.4-2.4L8 15a8 8 0 0 1 0-1.6l-1.4-1.1L8 9.9l1.7.6a8 8 0 0 1 1.4-.8l.3-1.8h2.8l.3 1.8a8 8 0 0 1 1.4.8l1.7-.6 1.4 2.4-1.4 1.1a8 8 0 0 1-.2 1.6Z" /></svg>
    }
    if (name === "shield") {
        return <svg {...shared}><path d="M12 3 19 6v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6l7-3Z" /><path d="m9 12 2 2 4-4" /></svg>
    }
    return <svg {...shared}><path d="m9 18 6-6-6-6" /></svg>
}

function App() {
    const [selectedFile, setSelectedFile] = useState(null)
    const [dragging, setDragging] = useState(false)
    const [error, setError] = useState("")
    const [activeTarget, setActiveTarget] = useState("page-title")
    const [openInDisabled, setOpenInDisabled] = useState(true)

    useEffect(() => {
        const input = document.getElementById("fileItem")
        const openIn = document.getElementById("OpenIn")
        if (!input || !openIn) return undefined

        const handleFile = () => {
            setSelectedFile(input.files && input.files[0] ? input.files[0] : null)
            setError("")
        }
        const syncOpenIn = () => setOpenInDisabled(openIn.disabled)
        input.addEventListener("change", handleFile)
        const observer = new MutationObserver(syncOpenIn)
        observer.observe(openIn, { attributes: true, attributeFilter: ["disabled"] })
        syncOpenIn()

        return () => {
            input.removeEventListener("change", handleFile)
            observer.disconnect()
        }
    }, [])

    function chooseFile() {
        const input = document.getElementById("fileItem")
        if (input) {
            input.value = ""
            input.click()
        }
    }

    function acceptDrop(file) {
        if (!file) return
        if (!/\.(bin|param|parm)$/i.test(file.name)) {
            setError("Choisis un fichier .bin, .param ou .parm.")
            setDragging(false)
            return
        }
        const input = document.getElementById("fileItem")
        const transfer = new DataTransfer()
        transfer.items.add(file)
        input.files = transfer.files
        input.dispatchEvent(new Event("change", { bubbles: true }))
        setDragging(false)
    }

    function navigate(event, item) {
        event.preventDefault()
        setActiveTarget(item.target)
        document.getElementById(item.target)?.scrollIntoView({ behavior: "smooth", block: "start" })
    }

    return <>
        <aside className="sidebar">
            <a className="brand" href="../index.html" aria-label="ArduPilot Web Tools">
                <span className="brand-mark">AP</span>
                <span><strong>ArduPilot</strong><small>WEB TOOLS</small></span>
            </a>
            <div className="sidebar-label">NAVIGATION</div>
            <nav className="side-nav" aria-label="Navigation du rapport">
                {navigation.map((item) => <React.Fragment key={item.target}>
                    {item.section && <div className="nav-section">{item.section}</div>}
                    <a
                        href={`#${item.target}`}
                        className={activeTarget === item.target ? "nav-link active" : "nav-link"}
                        onClick={(event) => navigate(event, item)}
                    >
                        <Icon name={item.target === "page-title" ? "activity" : item.target === "compliance-filter-bar" ? "settings" : item.target === "COMPASS" ? "compass" : "chevron"} />
                        <span>{item.label}</span>
                    </a>
                </React.Fragment>)}
            </nav>
            <div className="sidebar-bottom">
                <div className="local-card-icon"><Icon name="shield" /></div>
                <strong>Vos données restent locales</strong>
                <p>Le fichier reste local. À l’export PDF, seuls le résumé, les tableaux et les graphiques sont transmis au serveur.</p>
                <span className="local-pill"><i /> ANALYSE LOCALE</span>
            </div>
        </aside>

        <header className="topbar">
            <div className="breadcrumb"><span>ArduPilot</span><Icon name="chevron" /><strong>Hardware Report</strong></div>
            <div className="topbar-actions">
                <span className="connection-state"><i /> <span id="local-status-text">Mode hors ligne local</span></span>
                <button id="local-quit-btn" type="button" className="button button-subtle" hidden onClick={() => window.LocalCompliance && window.LocalCompliance.shutdown()}>Quitter</button>
                <button className="button button-subtle" type="button" disabled={openInDisabled} onClick={() => document.getElementById("OpenIn")?.click()}>
                    Ouvrir dans un outil
                </button>
                <button className="button button-primary button-small" type="button" onClick={chooseFile}>
                    <Icon name="upload" /> Importer un fichier
                </button>
            </div>
        </header>

        <section className="intro" id="page-title">
            <div>
                <div className="eyebrow"><span className="eyebrow-line" /> FLIGHT SYSTEM DIAGNOSTICS</div>
                <h1>Hardware <span>Report</span></h1>
                <p>Une lecture claire de votre contrôleur de vol, de ses capteurs et de l’état du véhicule.</p>
            </div>
            <div className="report-state">
                <span className={selectedFile ? "state-indicator ready" : "state-indicator"} />
                <div><strong>{selectedFile ? "Fichier sélectionné" : "En attente d’un fichier"}</strong><small>{selectedFile ? selectedFile.name : "Importez un log pour commencer"}</small></div>
            </div>
        </section>

        <section
            className={`upload-card${dragging ? " dragging" : ""}`}
            onDragOver={(event) => { event.preventDefault(); setDragging(true) }}
            onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setDragging(false) }}
            onDrop={(event) => { event.preventDefault(); acceptDrop(event.dataTransfer.files[0]) }}
            aria-label="Importer un log ou un fichier de paramètres"
        >
            <div className="upload-icon"><Icon name="upload" /></div>
            <div className="upload-copy">
                <h2>{selectedFile ? "Choisir un autre fichier" : "Commencez par importer un fichier"}</h2>
                <p>Glissez votre log ici, ou sélectionnez-le depuis votre ordinateur.</p>
                {error && <p className="upload-error" role="alert">{error}</p>}
                {selectedFile && <div className="selected-file"><span className="file-dot" />{selectedFile.name}<span>{(selectedFile.size / (1024 * 1024)).toFixed(1)} Mo</span></div>}
            </div>
            <button className="button button-primary" type="button" onClick={chooseFile}>
                {selectedFile ? "Remplacer le fichier" : "Parcourir les fichiers"}
                <Icon name="chevron" />
            </button>
            <div className="upload-meta"><span>FORMATS ACCEPTÉS</span><b>.BIN</b><b>.PARAM</b><b>.PARM</b><i /> Traitement local uniquement
            </div>
        </section>
    </>
}

createRoot(document.getElementById("app")).render(<App />)
