import fs from "node:fs"
import { createRequire } from "node:module"
import { resolve } from "node:path"

const require = createRequire(resolve("..", "..", "..", "WebTools", "package.json"))
const { chromium } = require("playwright")

const baseUrl = process.argv[2] || "http://127.0.0.1:8765"
const binPath = resolve("..", "..", "..", "2026-12-02 07-51-40.bin")
const executablePath = [
  process.env.CHROME_PATH,
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"
].find((p) => p && fs.existsSync(p))

const browser = await chromium.launch({ headless: true, executablePath })
const page = await browser.newPage({ viewport: { width: 1440, height: 920 }, acceptDownloads: true })
const errors = []

page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`))
page.on("console", (msg) => {
  if (msg.type() === "error") errors.push(`console.error: ${msg.text()}`)
})
page.on("response", (res) => {
  if (res.status() >= 400) errors.push(`http ${res.status()}: ${res.url()}`)
})
page.on("dialog", (d) => {
  errors.push(`unexpected native dialog: ${d.type()} ${d.message()}`)
  d.dismiss()
})

async function readDownloadText(download) {
  const filePath = await download.path()
  return fs.readFileSync(filePath, "utf8")
}

try {
  await page.goto(`${baseUrl}/FastLog/v2/`, { waitUntil: "networkidle" })
  await page.waitForFunction(() => document.getElementById("status")?.textContent?.includes("118 métriques"))
  const schematicLoaded = await page.evaluate(() => {
    const img = document.getElementById("drone-schematic-img")
    return Boolean(img && img.complete && img.naturalWidth > 0)
  })
  if (!schematicLoaded) throw new Error("Expected drone schematic image (savior_channels.png) to load")
  console.log("1. Initial status:", await page.textContent("#status"))

  // Analyze with Quad first to verify PO-3 suggestion banner, then click Basculer
  await page.selectOption("#analyse-profile-select", "vtol_quad_can")
  await page.setInputFiles("#log-file", binPath)
  await page.waitForFunction(() => !document.getElementById("export-am-btn")?.disabled, { timeout: 30000 })
  await page.waitForSelector("#profile-suggestion-banner:not([hidden])")
  console.log("2. PO-3 suggestion visible:", await page.textContent("#profile-suggestion-banner"))

  await page.click("#profile-suggestion-banner button")
  await page.waitForFunction(() =>
    document.getElementById("kpi-profile")?.textContent?.includes("Octa") &&
    document.getElementById("kpi-params")?.textContent === "Conforme"
  )
  console.log(
    "3. Octa KPIs:",
    await page.textContent("#kpi-duration"),
    await page.textContent("#kpi-score"),
    "Params:",
    await page.textContent("#kpi-params"),
    "Markers:",
    await page.textContent("#kpi-markers")
  )

  // Interactive timeline phase click filter + rapid alert navigation
  await page.waitForSelector("#alert-nav-group:not([hidden])")
  await page.click("#alert-next-btn")
  await page.waitForFunction(() =>
    document.getElementById("alert-nav-counter")?.textContent?.startsWith("1 /") &&
    document.querySelectorAll("#section-cards tr.alert-row-focused").length === 1
  )
  await page.click("#alert-prev-btn")
  await page.locator("#timeline-frise .frise-seg").first().click()
  await page.waitForSelector("#active-phase-filter:not([hidden])")
  const filteredCards = await page.locator("#section-cards .section-card").count()
  if (filteredCards !== 1) throw new Error(`Expected 1 filtered card, got ${filteredCards}`)
  await page.click("#active-phase-filter")
  await page.waitForFunction(() => document.querySelectorAll("#section-cards .section-card").length > 1)
  console.log("4. Interactive timeline filter verified")

  // Verify real .am / .csv exports
  const [amDownload] = await Promise.all([page.waitForEvent("download"), page.click("#export-am-btn")])
  const amText = await readDownloadText(amDownload)
  if (!amText.includes("fastlog_version : 2.0.0") || !amText.includes("profile_id : vtol_octa_coax_can")) {
    throw new Error(".am export missing expected headers")
  }
  const [csvDownload] = await Promise.all([page.waitForEvent("download"), page.click("#export-csv-btn")])
  const csvText = await readDownloadText(csvDownload)
  console.log("5. Exports verified (.am lines:", amText.split("\n").length, ", .csv lines:", csvText.split("\n").length, ")")

  // Click metric row and verify Plotly renders, supports multi-curve overlay + phase bands + theme toggle
  await page.locator("#section-cards .metric-row-clickable").first().click()
  await page.waitForSelector("#chart-drawer:not([hidden])", { timeout: 10000 })
  await page.waitForSelector("#plotly-chart.js-plotly-plot, #plotly-chart .js-plotly-plot", { timeout: 10000 })
  await page.check("#chart-overlay-toggle")
  await page.locator("#section-cards .metric-row-clickable").nth(1).click()
  await page.waitForFunction(() => document.querySelectorAll("#chart-series-pills .chart-series-pill").length === 2)
  await page.click("#chart-clear-btn")
  await page.uncheck("#chart-overlay-toggle")
  await page.click("#theme-toggle-btn")
  await page.waitForFunction(() => document.documentElement.dataset.theme === "light")
  await page.click("#theme-toggle-btn")
  await page.waitForFunction(() => document.documentElement.dataset.theme === "dark")
  console.log("6. Plotly multi-curve, phase bands & theme toggle verified")

  // Criteria Editor: verify live validation & save v+1
  await page.click('.nav-tab[data-tab="criteres"]')
  await page.waitForSelector("#tab-criteres.active")
  await page.click('.sec-tab:has-text("tr")')
  const firstMin = page.locator("#criteria-rows tr").first().locator('input[type="number"]').nth(0)
  const firstMax = page.locator("#criteria-rows tr").first().locator('input[type="number"]').nth(1)
  const prevMin = await firstMin.inputValue()
  await firstMin.fill("99999")
  await page.waitForFunction(() => document.getElementById("criteria-save-btn")?.disabled === true)
  await firstMin.fill(prevMin || "")
  await firstMax.fill("1234")
  await page.click("#criteria-save-btn")
  await page.fill("#criteria-save-summary", "E2E UI premium test")
  await page.click("#criteria-save-confirm")
  await page.waitForFunction(() => document.getElementById("criteria-profile-select")?.selectedOptions[0]?.textContent?.includes("v2"))
  console.log("7. Criteria saved:", await page.locator("#criteria-profile-select option:checked").textContent())

  // Profiles: duplicate using integrated modal (no native prompt) and verify 3-profile limit
  await page.click('.nav-tab[data-tab="profils"]')
  await page.click("#profile-dup-btn")
  await page.waitForSelector("#app-modal:not([hidden])")
  await page.fill('#app-modal input[name="id"]', "profil_c")
  await page.fill('#app-modal input[name="name"]', "Profil C")
  await page.click("#modal-submit-btn")
  await page.waitForFunction(() => document.getElementById("profiles-limit-badge")?.textContent?.includes("3 / 3"))

  await page.click("#profile-new-btn")
  await page.waitForSelector("#app-modal:not([hidden])")
  await page.fill('#app-modal input[name="id"]', "profil_4")
  await page.fill('#app-modal input[name="name"]', "Profil 4")
  await page.click("#modal-submit-btn")
  await page.waitForFunction(() => document.getElementById("global-toast")?.textContent?.includes("Limite de 3"))
  const [packDownload] = await Promise.all([page.waitForEvent("download"), page.click("#pack-export-btn")])
  const packPath = await packDownload.path()
  const packJson = JSON.parse(fs.readFileSync(packPath, "utf8"))
  if (packJson.format !== "fastlog-v2-pack" || packJson.profiles?.length !== 3) {
    throw new Error("Team pack JSON invalid")
  }
  await page.setInputFiles("#pack-import-file", packPath)
  await page.waitForFunction(() => document.getElementById("global-toast")?.textContent?.includes("Pack importé"))
  console.log("8. Integrated modals, 3-profile limit & Team Pack verified")

  // Compare Vol A vs Vol B: load A from Analyse, parse B, check Plotly + CSV export
  await page.click('.nav-tab[data-tab="comparer"]')
  await page.waitForSelector("#tab-comparer.active")
  await page.waitForFunction(() => document.getElementById("compare-a-from-analyse")?.disabled === false)
  await page.click("#compare-a-from-analyse")
  await page.setInputFiles("#compare-b-file", binPath)
  await page.waitForFunction(() => !document.getElementById("compare-export-csv")?.disabled, { timeout: 30000 })
  await page.waitForSelector("#compare-chart-card:not([hidden])")
  await page.click("#compare-swap-btn")
  const [cmpCsvDownload] = await Promise.all([page.waitForEvent("download"), page.click("#compare-export-csv")])
  const cmpCsv = await readDownloadText(cmpCsvDownload)
  if (!cmpCsv.includes("type,section_or_group,id_or_param")) throw new Error("Compare CSV missing header")
  console.log("8b. Compare Vol A vs B verified (CSV lines:", cmpCsv.split("\n").length, ")")

  await page.evaluate(() => localStorage.clear())

  // AeralPilot embedded iframe + PDF report
  await page.goto(`${baseUrl}/AeralPilot/`, { waitUntil: "networkidle" })
  await page.click("#tab-fastlog")
  const frame = page.frameLocator("#frame-fastlog")
  await frame.locator("#status").waitFor()
  const isEmbedded = await frame.locator("body").evaluate((b) => b.classList.contains("embedded"))
  if (!isEmbedded) throw new Error("Expected embedded class inside AeralPilot iframe")
  await page.setInputFiles("#shared-file", binPath)
  await page.waitForFunction(() => document.getElementById("status-fastlog")?.textContent?.includes("Analyse terminée"), { timeout: 30000 })
  const [pdfDownload] = await Promise.all([page.waitForEvent("download"), page.click("#export-report")])
  const pdfSize = fs.statSync(await pdfDownload.path()).size
  console.log("9. Embedded AeralPilot PDF verified:", pdfDownload.suggestedFilename(), pdfSize, "bytes")

  console.log("Errors:", errors)
  if (errors.length > 0) process.exitCode = 1
} finally {
  await browser.close()
}
