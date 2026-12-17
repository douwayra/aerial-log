import { showToast } from "./state.js"

export function setupCatalogView(state) {
  const searchInput = document.getElementById("catalog-search")
  const form = document.getElementById("catalog-add-form")
  const idInput = document.getElementById("cat-id")
  const labelInput = document.getElementById("cat-label")
  const kindSelect = document.getElementById("cat-kind")
  const sourceInput = document.getElementById("cat-source")
  const statSelect = document.getElementById("cat-stat")
  const groupAggSelect = document.getElementById("cat-group-agg")
  const exprInput = document.getElementById("cat-expr")
  const unitInput = document.getElementById("cat-unit")
  const sectionsInput = document.getElementById("cat-sections")
  const formStatus = document.getElementById("catalog-form-status")
  const rowsEl = document.getElementById("catalog-rows")

  function syncKindFields() {
    const kind = kindSelect.value
    const isFormula = kind === "formula"
    sourceInput.hidden = isFormula
    statSelect.hidden = isFormula
    groupAggSelect.hidden = kind !== "group"
    exprInput.hidden = !isFormula
  }

  function formatSource(metric) {
    if (metric.kind === "formula") return metric.expr
    if (metric.kind === "computed") return `fn:${metric.fn}`
    if ("role" in metric.source) return `role:${metric.source.role}.${metric.source.field}`
    return `${metric.source.message}${metric.source.instance === null ? "" : `[${metric.source.instance}]`}.${metric.source.field}`
  }

  function render() {
    const query = searchInput.value.trim().toLowerCase()
    const metrics = state.store.getMetrics().metrics.filter((m) => {
      if (!query) return true
      return `${m.id} ${m.label} ${m.amKey ?? ""} ${m.kind} ${m.sections.join(" ")}`
        .toLowerCase()
        .includes(query)
    })

    rowsEl.replaceChildren()
    for (const m of metrics) {
      const tr = document.createElement("tr")
      const cells = [
        m.id,
        m.label,
        m.kind,
        formatSource(m),
        m.stat?.kind ?? "—",
        m.unit || "—",
        m.sections.join(", "),
        m.amKey ?? "—"
      ]
      for (const text of cells) {
        const td = document.createElement("td")
        td.textContent = text
        tr.append(td)
      }
      rowsEl.append(tr)
    }
  }

  function parseSourceInput(raw) {
    const parts = raw.trim().split(":")
    if (parts[0] === "role" && parts.length === 3) {
      return { role: parts[1], field: parts[2] }
    }
    if (parts[0] === "msg" && parts.length === 4) {
      const inst = parts[2] === "null" || parts[2] === "" ? null : Number(parts[2])
      return { message: parts[1], instance: Number.isInteger(inst) ? inst : null, field: parts[3] }
    }
    throw new Error("Format source attendu : role:<nom>:<Champ> ou msg:<MSG>:<inst|null>:<Champ>")
  }

  kindSelect.addEventListener("change", syncKindFields)
  searchInput.addEventListener("input", render)

  form.addEventListener("submit", (event) => {
    event.preventDefault()
    formStatus.classList.remove("error")
    try {
      const id = idInput.value.trim()
      const label = labelInput.value.trim()
      const kind = kindSelect.value
      const unit = unitInput.value.trim()
      const sections = sectionsInput.value.split(",").map((s) => s.trim()).filter(Boolean)

      let metric
      if (kind === "formula") {
        metric = {
          id,
          label,
          kind: "formula",
          expr: exprInput.value.trim(),
          ...(unit ? { unit } : {}),
          decimals: 2,
          sections
        }
      } else if (kind === "group") {
        metric = {
          id,
          label,
          kind: "group",
          source: parseSourceInput(sourceInput.value),
          stat: { kind: statSelect.value },
          groupAgg: groupAggSelect.value,
          ...(unit ? { unit } : {}),
          decimals: 2,
          sections
        }
      } else {
        metric = {
          id,
          label,
          kind: "simple",
          source: parseSourceInput(sourceInput.value),
          stat: { kind: statSelect.value },
          ...(unit ? { unit } : {}),
          decimals: 2,
          sections
        }
      }

      state.store.addMetric(metric)
      state.persist()
      state.notify()
      form.reset()
      syncKindFields()
      formStatus.textContent = `Métrique "${id}" ajoutée au catalogue et disponible dans l'éditeur de critères.`
      showToast(`Métrique "${id}" ajoutée.`)
    } catch (error) {
      formStatus.classList.add("error")
      formStatus.textContent = error instanceof Error ? error.message : String(error)
    }
  })

  state.onChange(render)
  syncKindFields()
  render()
}
