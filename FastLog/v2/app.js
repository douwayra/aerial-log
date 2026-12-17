import { DataflashWorkerClient } from "./dist/worker/dataflash-worker-client.js"
import { initializeAppState, referenceText, showToast } from "./ui/state.js"
import { setupAnalyseView } from "./ui/analyse-view.js"
import { setupCompareView } from "./ui/compare-view.js"
import { buildFastLogPdfSections } from "./ui/report-builder.js"
import { setupCriteriaView } from "./ui/criteria-view.js"
import { setupProfilesView } from "./ui/profiles-view.js"
import { setupCatalogView } from "./ui/catalog-view.js"
import { setupBatchView } from "./ui/batch-view.js"

const workerClient = new DataflashWorkerClient()
let compareViewController = null
const THEME_KEY = "fastlog.v2.theme"

function notifyParent(type, details) {
  if (window.parent === window) return
  window.parent.postMessage({ type, ...details }, window.location.origin)
}

function setupShellChrome() {
  const params = new URLSearchParams(window.location.search)
  const isEmbedded = params.get("embedded") === "1" || window.parent !== window
  document.body.classList.toggle("embedded", isEmbedded)

  const themeBtn = document.getElementById("theme-toggle-btn")
  const applyTheme = (theme) => {
    document.documentElement.dataset.theme = theme
    if (themeBtn) themeBtn.textContent = theme === "dark" ? "Thème clair" : "Thème sombre"
  }

  let initialTheme = "dark"
  try {
    const saved = localStorage.getItem(THEME_KEY)
    if (saved === "light" || saved === "dark") initialTheme = saved
  } catch {
    // Ignore storage errors
  }
  applyTheme(initialTheme)

  themeBtn?.addEventListener("click", () => {
    const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark"
    applyTheme(next)
    try { localStorage.setItem(THEME_KEY, next) } catch {}
    window.dispatchEvent(new CustomEvent("fastlog:theme-change", { detail: { theme: next } }))
  })

  const guideBtn = document.getElementById("open-guide-btn")
  const guideModal = document.getElementById("guide-modal")
  const guideCloseBtn = document.getElementById("guide-close-btn")
  const guideFrame = document.getElementById("guide-frame")
  const closeGuide = () => { if (guideModal) guideModal.hidden = true }
  guideBtn?.addEventListener("click", () => {
    if (!guideModal || !guideFrame) return
    if (!guideFrame.getAttribute("src")) guideFrame.setAttribute("src", "./guide.html")
    guideModal.hidden = false
  })
  guideCloseBtn?.addEventListener("click", closeGuide)
  guideModal?.addEventListener("click", (event) => {
    if (event.target === guideModal) closeGuide()
  })
  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && guideModal && !guideModal.hidden) closeGuide()
  })
}

function setupNavigation() {
  const buttons = [...document.querySelectorAll(".nav-tab")]
  const panels = [...document.querySelectorAll(".tab-panel")]

  const activate = (tabId) => {
    for (const button of buttons) {
      const active = button.dataset.tab === tabId
      button.classList.toggle("active", active)
      button.setAttribute("aria-selected", String(active))
    }
    for (const panel of panels) {
      const active = panel.id === `tab-${tabId}`
      panel.hidden = !active
      panel.classList.toggle("active", active)
    }
  }

  for (const button of buttons) {
    button.addEventListener("click", () => activate(button.dataset.tab))
  }
}

window.addEventListener("pagehide", () => {
  workerClient.dispose()
  compareViewController?.dispose()
}, { once: true })

setupShellChrome()
setupNavigation()

if (
  "serviceWorker" in navigator &&
  (window.location.protocol === "https:" || window.location.hostname === "localhost") &&
  !window.fastlogDesktop?.isElectron
) {
  navigator.serviceWorker.register("/sw.js").catch(() => {})
}

initializeAppState()
  .then((state) => {
    window.FastLogProfileManager = {
      getActiveProfile() {
        const profile = state.store.getProfile(state.activeProfileId)
        return {
          name: profile.name,
          params: Object.fromEntries(
            Object.entries(profile.referenceParams).map(([name, ref]) => [name, referenceText(ref)])
          )
        }
      }
    }

    window.FastLogReportProvider = {
      buildSections() {
        return buildFastLogPdfSections(state)
      }
    }

    const analyse = setupAnalyseView(state, workerClient, notifyParent)
    compareViewController = setupCompareView(state)
    setupCriteriaView(state)
    setupProfilesView(state, workerClient)
    setupCatalogView(state)
    setupBatchView(state, workerClient)

    window.addEventListener("message", async (event) => {
      if (
        event.origin !== window.location.origin ||
        event.source !== window.parent ||
        event.data?.type !== "AERAL_PILOT_LOAD_FILE" ||
        typeof event.data.name !== "string" ||
        !(event.data.bytes instanceof ArrayBuffer)
      ) return
      await analyse.loadAndAnalyzeBin(event.data.name, event.data.bytes)
    })
  })
  .catch((error) => {
    const message = error instanceof Error ? error.message : String(error)
    const statusEl = document.getElementById("status")
    if (statusEl) {
      statusEl.textContent = message
      statusEl.classList.add("error")
    }
    showToast(message, true)
  })
