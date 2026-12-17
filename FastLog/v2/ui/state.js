import { BrowserConfigStore } from "../dist/config/browser-store.js"

export const FASTLOG_VERSION = "2.0.0"
const STORAGE_KEY = "fastlog.v2.workspace.v1"
const SELECTED_PROFILE_KEY = "fastlog.v2.selectedProfileId"

export function getDesktopBridge() {
  try {
    if (window.fastlogDesktop?.isElectron) return window.fastlogDesktop
    if (window.parent && window.parent !== window && window.parent.fastlogDesktop?.isElectron) {
      return window.parent.fastlogDesktop
    }
  } catch {
    // Cross-origin guard
  }
  return null
}

async function loadJson(path) {
  const response = await fetch(path, { cache: "no-store" })
  if (!response.ok) throw new Error(`Impossible de charger ${path} (${response.status}).`)
  return response.json()
}

export function showToast(message, isError = false) {
  const toast = document.getElementById("global-toast")
  if (!toast) return
  toast.textContent = message
  toast.classList.toggle("error", isError)
  toast.hidden = false
  clearTimeout(showToast._timer)
  showToast._timer = setTimeout(() => {
    toast.hidden = true
  }, 5000)
}

export function downloadTextFile(filename, content, mimeType = "text/plain;charset=utf-8") {
  const blob = new Blob([content], { type: mimeType })
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = url
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function formatNumber(value, decimals = 2) {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—"
  return new Intl.NumberFormat("fr-FR", {
    maximumFractionDigits: decimals,
    minimumFractionDigits: 0
  }).format(value)
}

export function statusLabel(status) {
  const labels = {
    OK: "OK",
    ALERT: "ALERT",
    WARN: "WARN",
    NA: "n/a",
    DISABLED: "Désactivé",
    MISSING_PHASE: "Phase absente",
    ERROR: "Erreur",
    MATCH: "OK",
    MISMATCH: "ÉCART",
    MISSING: "ABSENT",
    IGNORED: "Ignoré"
  }
  return labels[status] ?? status
}

export function statusClass(status) {
  return `state state-${String(status).toLowerCase()}`
}

export function referenceText(reference) {
  if (!reference) return "—"
  if (reference.mode === "ignore") return "Ignoré"
  if (reference.mode === "exact") return String(reference.value)
  if (reference.mode === "list") return reference.values.join(", ")
  const tol = typeof reference.tol === "number"
    ? `±${reference.tol}`
    : `±${reference.tol.relativePercent} %`
  return `${reference.value} ${tol}`
}

export async function initializeAppState() {
  const [sections, defaultMetrics, quadProfile, octaProfile, defaultExclusions] = await Promise.all([
    loadJson("./config/sections.json"),
    loadJson("./config/metrics.json"),
    loadJson("./profiles/vtol_quad_can.json"),
    loadJson("./profiles/vtol_octa_coax_can.json"),
    loadJson("./config/param-exclusions.json")
  ])

  let metrics = defaultMetrics
  let profiles = [quadProfile, octaProfile]
  let exclusions = defaultExclusions

  const bridge = getDesktopBridge()
  let saved = null
  if (bridge) {
    try {
      saved = await bridge.loadWorkspace()
    } catch {
      saved = null
    }
  }
  if (!saved) {
    try {
      const savedRaw = localStorage.getItem(STORAGE_KEY)
      if (savedRaw) saved = JSON.parse(savedRaw)
    } catch {
      saved = null
    }
  }

  if (saved?.metrics?.metrics && Array.isArray(saved.metrics.metrics)) {
    metrics = saved.metrics
  }
  if (Array.isArray(saved?.profiles) && saved.profiles.length > 0) {
    profiles = saved.profiles
  }
  if (Array.isArray(saved?.exclusions)) {
    exclusions = saved.exclusions
  }

  let store
  try {
    store = new BrowserConfigStore(sections, metrics, profiles, exclusions, 3)
  } catch {
    store = new BrowserConfigStore(sections, defaultMetrics, [quadProfile, octaProfile], defaultExclusions, 3)
  }

  const savedId = (() => {
    try { return localStorage.getItem(SELECTED_PROFILE_KEY) } catch { return null }
  })()
  const activeProfileId = savedId && store.hasProfile(savedId)
    ? savedId
    : store.listProfiles()[0]?.id ?? ""

  const state = {
    store,
    activeProfileId,
    listeners: new Set(),
    lastParsedLog: null,
    lastAnalysis: null,
    lastFileName: "",
    lastPrfText: "",
    batchAmFiles: []
  }

  state.persist = () => {
    const payload = {
      metrics: state.store.getMetrics(),
      profiles: state.store.listProfiles(),
      exclusions: state.store.getExclusions()
    }
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload))
      if (state.activeProfileId) {
        localStorage.setItem(SELECTED_PROFILE_KEY, state.activeProfileId)
      }
    } catch {
      // Ignore quota errors in restricted webviews
    }
    const desktopBridge = getDesktopBridge()
    if (desktopBridge) {
      desktopBridge.saveWorkspace(payload).catch(() => {})
    }
  }

  state.setActiveProfileId = (profileId) => {
    if (!state.store.hasProfile(profileId)) return
    state.activeProfileId = profileId
    state.persist()
    state.notify()
  }

  state.onChange = (fn) => {
    state.listeners.add(fn)
    return () => state.listeners.delete(fn)
  }

  state.notify = () => {
    for (const fn of state.listeners) fn()
  }

  state.resetToDefaults = () => {
    try {
      localStorage.removeItem(STORAGE_KEY)
      localStorage.removeItem(SELECTED_PROFILE_KEY)
    } catch {
      // Ignore storage errors
    }
    const desktopBridge = getDesktopBridge()
    if (desktopBridge) {
      desktopBridge.saveWorkspace(null).finally(() => window.location.reload())
      return
    }
    window.location.reload()
  }

  return state
}
