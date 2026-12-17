import { formatCriterionThreshold } from "../dist/config/threshold-format.js"
import { openConfirmModal } from "./modal.js"
import { downloadTextFile, showToast } from "./state.js"

export function setupCriteriaView(state) {
  const profileSelect = document.getElementById("criteria-profile-select")
  const compareSelect = document.getElementById("criteria-compare-select")
  const copyToggleBtn = document.getElementById("criteria-copy-toggle")
  const copyPanel = document.getElementById("criteria-copy-panel")
  const copySourceSelect = document.getElementById("copy-source-select")
  const copyTargetSelect = document.getElementById("copy-target-select")
  const copyScopeSelect = document.getElementById("copy-scope-select")
  const copyOverwriteCheck = document.getElementById("copy-overwrite")
  const copyApplyBtn = document.getElementById("copy-apply-btn")
  const copyCancelBtn = document.getElementById("copy-cancel-btn")
  const importBtn = document.getElementById("criteria-import-btn")
  const importInput = document.getElementById("criteria-import-input")
  const exportBtn = document.getElementById("criteria-export-btn")
  const saveBtn = document.getElementById("criteria-save-btn")
  const savePanel = document.getElementById("criteria-save-panel")
  const saveAuthorInput = document.getElementById("criteria-save-author")
  const saveSummaryInput = document.getElementById("criteria-save-summary")
  const saveConfirmBtn = document.getElementById("criteria-save-confirm")
  const saveCancelBtn = document.getElementById("criteria-save-cancel")
  const sectionTabsEl = document.getElementById("criteria-section-tabs")
  const searchInput = document.getElementById("criteria-search")
  const onlyDiffCheck = document.getElementById("criteria-only-diff")
  const onlyEnabledCheck = document.getElementById("criteria-only-enabled")
  const validationStatusEl = document.getElementById("criteria-validation-status")
  const refHeaderEl = document.getElementById("criteria-ref-header")
  const rowsEl = document.getElementById("criteria-rows")
  const addSectionSelect = document.getElementById("add-criterion-section")
  const addMetricSelect = document.getElementById("add-criterion-metric")
  const addMinInput = document.getElementById("add-criterion-min")
  const addMaxInput = document.getElementById("add-criterion-max")
  const addSeveritySelect = document.getElementById("add-criterion-severity")
  const addBtn = document.getElementById("add-criterion-btn")

  let activeSection = "ALL"
  let draftProfile = null
  let isDirty = false

  function setDirty(dirty) {
    isDirty = dirty
    saveBtn.textContent = dirty ? "Enregistrer *" : "Enregistrer"
  }

  function loadDraft() {
    draftProfile = state.store.getProfile(state.activeProfileId)
    setDirty(false)
  }

  function validateDraft() {
    if (!draftProfile) return []
    const errors = []
    for (const criterion of draftProfile.criteria) {
      if (criterion.min !== null && !Number.isFinite(criterion.min)) {
        errors.push(`${criterion.section}/${criterion.metric}: min invalide`)
      }
      if (criterion.max !== null && !Number.isFinite(criterion.max)) {
        errors.push(`${criterion.section}/${criterion.metric}: max invalide`)
      }
      if (criterion.min !== null && criterion.max !== null && criterion.min >= criterion.max) {
        errors.push(`${criterion.section}/${criterion.metric}: min (${criterion.min}) >= max (${criterion.max})`)
      }
    }
    validationStatusEl.textContent = errors.length > 0
      ? `Erreur(s) : ${errors[0]}${errors.length > 1 ? ` (+${errors.length - 1})` : ""}`
      : ""
    saveBtn.disabled = errors.length > 0
    return errors
  }

  function populateProfileSelectors() {
    const profiles = state.store.listProfiles()
    const currentId = draftProfile?.id ?? state.activeProfileId
    const previousCompare = compareSelect.value

    profileSelect.replaceChildren()
    compareSelect.replaceChildren()
    copySourceSelect.replaceChildren()
    copyTargetSelect.replaceChildren()

    const noneOption = document.createElement("option")
    noneOption.value = ""
    noneOption.textContent = "— Aucun —"
    compareSelect.append(noneOption)

    for (const profile of profiles) {
      const opt1 = document.createElement("option")
      opt1.value = profile.id
      opt1.textContent = `${profile.name} (v${profile.version})`
      profileSelect.append(opt1)

      const optSource = document.createElement("option")
      optSource.value = profile.id
      optSource.textContent = profile.name
      copySourceSelect.append(optSource)

      const optTarget = document.createElement("option")
      optTarget.value = profile.id
      optTarget.textContent = profile.name
      copyTargetSelect.append(optTarget)

      if (profile.id !== currentId) {
        const opt2 = document.createElement("option")
        opt2.value = profile.id
        opt2.textContent = profile.name
        compareSelect.append(opt2)
      }
    }

    profileSelect.value = currentId
    copySourceSelect.value = currentId
    const otherProfile = profiles.find((p) => p.id !== currentId)
    copyTargetSelect.value = otherProfile ? otherProfile.id : currentId
    if (previousCompare && profiles.some((p) => p.id === previousCompare && p.id !== currentId)) {
      compareSelect.value = previousCompare
    } else {
      const other = profiles.find((p) => p.id !== currentId)
      compareSelect.value = other ? other.id : ""
    }
  }

  function renderSectionTabs() {
    const sections = [...state.store.getSections().sections].sort((a, b) => a.order - b.order)
    sectionTabsEl.replaceChildren()

    const makeTab = (id, label) => {
      const btn = document.createElement("button")
      btn.type = "button"
      btn.className = `sec-tab${activeSection === id ? " active" : ""}`
      btn.textContent = label
      btn.addEventListener("click", () => {
        activeSection = id
        renderSectionTabs()
        renderAddControls()
        renderTable()
      })
      sectionTabsEl.append(btn)
    }

    makeTab("ALL", "Toutes")
    for (const sec of sections) {
      makeTab(sec.id, sec.id)
    }
  }

  function renderAddControls() {
    if (!draftProfile) return
    const sections = [...state.store.getSections().sections].sort((a, b) => a.order - b.order)
    const prevSection = addSectionSelect.value
    addSectionSelect.replaceChildren()
    for (const sec of sections) {
      const opt = document.createElement("option")
      opt.value = sec.id
      opt.textContent = `${sec.id} — ${sec.label}`
      addSectionSelect.append(opt)
    }
    if (activeSection !== "ALL") {
      addSectionSelect.value = activeSection
    } else if (prevSection && sections.some((s) => s.id === prevSection)) {
      addSectionSelect.value = prevSection
    }

    const targetSection = addSectionSelect.value
    const existingKeys = new Set(draftProfile.criteria.map((c) => `${c.section}\u0000${c.metric}`))
    const available = state.store.availableMetricsForSection(targetSection, draftProfile)
      .filter((m) => !existingKeys.has(`${targetSection}\u0000${m.id}`))
      .sort((a, b) => a.id.localeCompare(b.id))

    addMetricSelect.replaceChildren()
    if (available.length === 0) {
      const opt = document.createElement("option")
      opt.value = ""
      opt.textContent = "Toutes les métriques disponibles sont déjà ajoutées"
      addMetricSelect.append(opt)
      addBtn.disabled = true
    } else {
      for (const metric of available) {
        const opt = document.createElement("option")
        opt.value = metric.id
        opt.textContent = `${metric.id} (${metric.label})`
        addMetricSelect.append(opt)
      }
      addBtn.disabled = false
    }
  }

  function renderTable() {
    if (!draftProfile) return
    const metricsById = new Map(state.store.getMetrics().metrics.map((m) => [m.id, m]))
    const sectionsOrder = new Map(state.store.getSections().sections.map((s) => [s.id, s.order]))
    const compareId = compareSelect.value
    const compareProfile = compareId && state.store.hasProfile(compareId)
      ? state.store.getProfile(compareId)
      : null
    const compareMap = new Map(
      (compareProfile?.criteria ?? []).map((c) => [`${c.section}\u0000${c.metric}`, c])
    )
    refHeaderEl.textContent = compareProfile ? `Réf. (${compareProfile.name})` : "Réf."

    const query = searchInput.value.trim().toLowerCase()
    const onlyDiff = onlyDiffCheck.checked
    const onlyEnabled = onlyEnabledCheck.checked

    const rows = [...draftProfile.criteria]
      .sort((a, b) =>
        (sectionsOrder.get(a.section) ?? 999) - (sectionsOrder.get(b.section) ?? 999) ||
        a.metric.localeCompare(b.metric)
      )
      .filter((criterion) => {
        if (activeSection !== "ALL" && criterion.section !== activeSection) return false
        if (onlyEnabled && !criterion.enabled) return false
        const ref = compareMap.get(`${criterion.section}\u0000${criterion.metric}`)
        const differs = compareProfile
          ? (!ref || ref.min !== criterion.min || ref.max !== criterion.max || ref.enabled !== criterion.enabled || ref.severity !== criterion.severity)
          : false
        if (onlyDiff && !differs) return false
        if (!query) return true
        const metric = metricsById.get(criterion.metric)
        return `${criterion.section} ${criterion.metric} ${metric?.label ?? ""} ${criterion.note ?? ""}`
          .toLowerCase()
          .includes(query)
      })

    rowsEl.replaceChildren()
    if (rows.length === 0) {
      const tr = document.createElement("tr")
      const td = document.createElement("td")
      td.colSpan = 11
      td.className = "empty-state"
      td.textContent = "Aucun critère dans cette vue."
      tr.append(td)
      rowsEl.append(tr)
      validateDraft()
      return
    }

    for (const criterion of rows) {
      const metric = metricsById.get(criterion.metric)
      const ref = compareMap.get(`${criterion.section}\u0000${criterion.metric}`)
      const differs = Boolean(compareProfile && (
        !ref || ref.min !== criterion.min || ref.max !== criterion.max ||
        ref.enabled !== criterion.enabled || ref.severity !== criterion.severity
      ))
      const invalid = criterion.min !== null && criterion.max !== null && criterion.min >= criterion.max

      const tr = document.createElement("tr")
      if (invalid) tr.className = "row-invalid"

      const enabledTd = document.createElement("td")
      const check = document.createElement("input")
      check.type = "checkbox"
      check.checked = criterion.enabled
      check.addEventListener("change", () => {
        criterion.enabled = check.checked
        setDirty(true)
        validateDraft()
      })
      enabledTd.append(check)

      const secTd = document.createElement("td")
      secTd.textContent = criterion.section

      const metricTd = document.createElement("td")
      metricTd.textContent = criterion.metric
      metricTd.title = metric?.description || metric?.label || criterion.metric

      const unitTd = document.createElement("td")
      unitTd.textContent = metric?.unit || "—"

      const labelTd = document.createElement("td")
      labelTd.className = "muted-text"
      const updateLabel = () => {
        labelTd.textContent = formatCriterionThreshold(criterion, metric?.unit ?? "")
        const nowInvalid = criterion.min !== null && criterion.max !== null && criterion.min >= criterion.max
        tr.classList.toggle("row-invalid", nowInvalid)
        validateDraft()
      }

      const minTd = document.createElement("td")
      const minInput = document.createElement("input")
      minInput.type = "number"
      minInput.step = "any"
      minInput.className = "num-input"
      minInput.value = criterion.min === null ? "" : String(criterion.min)
      minInput.addEventListener("input", () => {
        const raw = minInput.value.trim()
        criterion.min = raw === "" ? null : Number(raw)
        setDirty(true)
        updateLabel()
      })
      minTd.append(minInput)

      const maxTd = document.createElement("td")
      const maxInput = document.createElement("input")
      maxInput.type = "number"
      maxInput.step = "any"
      maxInput.className = "num-input"
      maxInput.value = criterion.max === null ? "" : String(criterion.max)
      maxInput.addEventListener("input", () => {
        const raw = maxInput.value.trim()
        criterion.max = raw === "" ? null : Number(raw)
        setDirty(true)
        updateLabel()
      })
      maxTd.append(maxInput)

      labelTd.textContent = formatCriterionThreshold(criterion, metric?.unit ?? "")

      const refTd = document.createElement("td")
      if (compareProfile) {
        refTd.textContent = ref ? `${ref.min ?? "—"} / ${ref.max ?? "—"}` : "absent"
        if (differs) {
          const badge = document.createElement("span")
          badge.className = "diff-badge"
          badge.textContent = "≠"
          refTd.append(badge)
        }
      } else {
        refTd.textContent = "—"
      }

      const sevTd = document.createElement("td")
      const sevSelect = document.createElement("select")
      for (const sev of ["ALERT", "WARN"]) {
        const opt = document.createElement("option")
        opt.value = sev
        opt.textContent = sev
        sevSelect.append(opt)
      }
      sevSelect.value = criterion.severity
      sevSelect.addEventListener("change", () => {
        criterion.severity = sevSelect.value
        setDirty(true)
      })
      sevTd.append(sevSelect)

      const noteTd = document.createElement("td")
      const noteInput = document.createElement("input")
      noteInput.type = "text"
      noteInput.className = "text-input"
      noteInput.value = criterion.note ?? ""
      noteInput.placeholder = "Note…"
      noteInput.addEventListener("input", () => {
        const text = noteInput.value.trim()
        if (text) criterion.note = text
        else delete criterion.note
        setDirty(true)
      })
      noteTd.append(noteInput)

      const delTd = document.createElement("td")
      const delBtn = document.createElement("button")
      delBtn.type = "button"
      delBtn.className = "btn btn-danger btn-sm"
      delBtn.textContent = "×"
      delBtn.title = "Supprimer ce critère"
      delBtn.addEventListener("click", () => {
        draftProfile.criteria = draftProfile.criteria.filter((c) =>
          !(c.section === criterion.section && c.metric === criterion.metric)
        )
        setDirty(true)
        renderAddControls()
        renderTable()
      })
      delTd.append(delBtn)

      tr.append(enabledTd, secTd, metricTd, unitTd, minTd, maxTd, labelTd, refTd, sevTd, noteTd, delTd)
      rowsEl.append(tr)
    }

    validateDraft()
  }

  profileSelect.addEventListener("change", async () => {
    if (isDirty) {
      const ok = await openConfirmModal({
        title: "Modifications non enregistrées",
        message: "Des modifications sur les critères n'ont pas été enregistrées. Changer de profil quand même ?",
        confirmLabel: "Changer de profil",
        danger: true
      })
      if (!ok) {
        profileSelect.value = draftProfile?.id ?? state.activeProfileId
        return
      }
    }
    state.setActiveProfileId(profileSelect.value)
  })
  compareSelect.addEventListener("change", () => renderTable())
  searchInput.addEventListener("input", () => renderTable())
  onlyDiffCheck.addEventListener("change", () => renderTable())
  onlyEnabledCheck.addEventListener("change", () => renderTable())
  addSectionSelect.addEventListener("change", () => renderAddControls())

  addBtn.addEventListener("click", () => {
    if (!draftProfile) return
    const section = addSectionSelect.value
    const metric = addMetricSelect.value
    if (!section || !metric) return
    const min = addMinInput.value.trim() === "" ? null : Number(addMinInput.value)
    const max = addMaxInput.value.trim() === "" ? null : Number(addMaxInput.value)
    if ((min !== null && !Number.isFinite(min)) || (max !== null && !Number.isFinite(max))) {
      showToast("Les bornes min/max doivent être numériques.", true)
      return
    }
    if (min !== null && max !== null && min >= max) {
      showToast("Min doit être strictement inférieur à Max.", true)
      return
    }
    draftProfile.criteria.push({
      section,
      metric,
      min,
      max,
      enabled: true,
      severity: addSeveritySelect.value
    })
    addMinInput.value = ""
    addMaxInput.value = ""
    setDirty(true)
    renderAddControls()
    renderTable()
  })

  copyToggleBtn.addEventListener("click", () => {
    copyPanel.hidden = !copyPanel.hidden
  })
  copyCancelBtn.addEventListener("click", () => { copyPanel.hidden = true })
  copyApplyBtn.addEventListener("click", () => {
    try {
      const sourceId = copySourceSelect.value
      const targetId = copyTargetSelect.value
      if (!sourceId || !targetId) return
      if (sourceId === targetId) {
        showToast("Choisissez deux profils différents (source et cible).", true)
        return
      }
      const scope = copyScopeSelect.value
      if (scope === "current" && activeSection === "ALL") {
        showToast("Sélectionnez d'abord un onglet de section précis pour copier une seule section.", true)
        return
      }
      const { profile, copied, overwritten } = state.store.copyCriteria(sourceId, targetId, {
        ...(scope === "current" ? { section: activeSection } : {}),
        overwriteExisting: copyOverwriteCheck.checked
      })
      if (targetId === state.activeProfileId) draftProfile = profile
      copyPanel.hidden = true
      state.persist()
      state.notify()
      showToast(`Copie vers "${profile.name}" effectuée : ${copied} ajoutés, ${overwritten} remplacés.`)
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), true)
    }
  })

  saveBtn.addEventListener("click", () => {
    if (validateDraft().length > 0) return
    savePanel.hidden = false
    saveSummaryInput.focus()
  })
  saveCancelBtn.addEventListener("click", () => { savePanel.hidden = true })
  saveConfirmBtn.addEventListener("click", () => {
    try {
      const saved = state.store.saveProfile(
        draftProfile,
        saveSummaryInput.value,
        saveAuthorInput.value
      )
      draftProfile = saved
      saveSummaryInput.value = ""
      savePanel.hidden = true
      setDirty(false)
      state.persist()
      state.notify()
      showToast(`Profil "${saved.name}" enregistré (v${saved.version}).`)
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), true)
    }
  })

  exportBtn.addEventListener("click", () => {
    if (!draftProfile) return
    downloadTextFile(`${draftProfile.id}.json`, `${JSON.stringify(draftProfile, null, 2)}\n`, "application/json;charset=utf-8")
  })
  importBtn.addEventListener("click", () => importInput.click())
  importInput.addEventListener("change", async () => {
    const file = importInput.files?.[0]
    if (!file) return
    try {
      const imported = state.store.importProfileJson(await file.text(), file.name)
      state.activeProfileId = imported.id
      state.persist()
      state.notify()
      showToast(`Profil "${imported.name}" importé et validé.`)
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), true)
    } finally {
      importInput.value = ""
    }
  })

  state.onChange(() => {
    loadDraft()
    populateProfileSelectors()
    renderSectionTabs()
    renderAddControls()
    renderTable()
  })

  loadDraft()
  populateProfileSelectors()
  renderSectionTabs()
  renderAddControls()
  renderTable()
}
