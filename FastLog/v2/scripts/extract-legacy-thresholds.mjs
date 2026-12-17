import { readFile, writeFile } from "node:fs/promises"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const scriptDirectory = dirname(fileURLToPath(import.meta.url))
const v2Directory = resolve(scriptDirectory, "..")
const legacyPath = resolve(v2Directory, "..", "FastLog.js")
const outputPath = resolve(v2Directory, "config", "legacy-thresholds.json")
const expectedCount = 162

const source = await readFile(legacyPath, "utf8")
const arrayMatch = source.match(/const thresholds = \[([\s\S]*?)\n\];/)
if (!arrayMatch) throw new Error(`Could not find the legacy threshold array in ${legacyPath}.`)

const rowPattern = /\{\s*step:\s*'([^']+)',\s*champ:\s*'([^']+)',\s*min:\s*(null|-?\d+(?:\.\d+)?),\s*max:\s*(null|-?\d+(?:\.\d+)?)\s*\}/g
const thresholds = [...arrayMatch[1].matchAll(rowPattern)].map((match) => ({
  section: match[1],
  metric: match[2],
  min: match[3] === "null" ? null : Number(match[3]),
  max: match[4] === "null" ? null : Number(match[4])
}))

if (thresholds.length !== expectedCount) {
  throw new Error(
    `Expected ${expectedCount} legacy thresholds, found ${thresholds.length}; review the extraction before updating the expected count.`
  )
}

const keys = new Set()
for (const threshold of thresholds) {
  const key = `${threshold.section}\u0000${threshold.metric}`
  if (keys.has(key)) {
    throw new Error(`Duplicate legacy threshold "${threshold.section}/${threshold.metric}".`)
  }
  keys.add(key)
}

const inventory = {
  status: "inventory-only-not-an-active-profile",
  source: "../../FastLog.js",
  thresholds
}
await writeFile(outputPath, `${JSON.stringify(inventory, null, 2)}\n`, "utf8")
console.log(`Extracted ${thresholds.length} thresholds to ${outputPath}.`)
