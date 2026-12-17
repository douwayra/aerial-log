import fs from "node:fs"
import { createRequire } from "node:module"
import { resolve } from "node:path"
import { pathToFileURL } from "node:url"

const require = createRequire(resolve("..", "..", "..", "WebTools", "package.json"))
const { chromium } = require("playwright")

const htmlPath = resolve("..", "..", "Guide_utilisation_FastLog_v2.html")
const pdfPath = resolve("..", "..", "Guide_utilisation_FastLog_v2.pdf")
const executablePath = [
  process.env.CHROME_PATH,
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"
].find((p) => p && fs.existsSync(p))

const browser = await chromium.launch({ headless: true, executablePath })
try {
  const page = await browser.newPage()
  await page.goto(pathToFileURL(htmlPath).href, { waitUntil: "load" })
  await page.pdf({
    path: pdfPath,
    format: "A4",
    printBackground: true,
    displayHeaderFooter: true,
    headerTemplate: "<div></div>",
    footerTemplate:
      '<div style="width:100%;font-size:9px;color:#677b88;text-align:center;font-family:Segoe UI,Arial,sans-serif;">Aerial Log — Guide d’utilisation FastLog v2 &nbsp;|&nbsp; Page <span class="pageNumber"></span> / <span class="totalPages"></span></div>',
    margin: { top: "12mm", bottom: "16mm", left: "12mm", right: "12mm" }
  })
  console.log("PDF generated:", pdfPath, fs.statSync(pdfPath).size, "bytes")
} finally {
  await browser.close()
}
