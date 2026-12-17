import { parseParameterFile, toParameterReferences } from "../dist/params/parameter-import.js"
import { deriveRolesFromParameters } from "../dist/roles/role-derivation.js"
import { openConfirmModal, openFormModal } from "./modal.js"
import { downloadTextFile, referenceText, showToast, statusClass } from "./state.js"

function matchesGlobList(name, exclusions) {
  for (const ex of exclusions) {
    for (const pattern of ex.patterns) {
      const escaped = pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\\\*/g, ".*")
      if (new RegExp(`^${escaped}$`, "i").test(name)) return true
    }
  }
  return false
}

export function setupProfilesView(state, workerClient) {
  const selectEl = document.getElementById("profiles-select")
  const limitBadge = document.getElementById("profiles-limit-badge")
  const newBtn = document.getElementById("profile-new-btn")
  const dupBtn = document.getElementById("profile-dup-btn")
  const renameBtn = document.getElementById("profile-rename-btn")
  const delBtn = document.getElementById("profile-del-btn")
  const importBtn = document.getElementById("profile-import-btn")
  const importFile = document.getElementById("profile-import-file")
  const exportBtn = document.getElementById("profile-export-btn")
  const packImportBtn = document.getElementById("pack-import-btn")
  const packImportFile = document.getElementById("pack-import-file")
  const packExportBtn = document.getElementById("pack-export-btn")
  const resetBtn = document.getElementById("profile-reset-btn")

  const identityForm = document.getElementById("profile-identity-form")
  const saveMetaBtn = document.getElementById("profile-save-meta-btn")
  const sectionsToggles = document.getElementById("profile-sections-toggles")
  const markersOverrides = document.getElementById("profile-markers-overrides")
  const rolesEditor = document.getElementById("profile-roles-editor")
  const newRoleName = document.getElementById("new-role-name")
  const newRoleKind = document.getElementById("new-role-kind")
  const newRoleMsg = document.getElementById("new-role-msg")
  const newRoleTarget = document.getElementById("new-role-target")
  const addRoleBtn = document.getElementById("add-role-btn")
  const changelogEl = document.getElementById("profile-changelog")

  const refImportBtn = document.getElementById("ref-param-import-btn")
  const refImportFile = document.getElementById("ref-param-file")
  const refExclusionsBtn = document.getElementById("ref-exclusions-btn")
  const refExclusionsPanel = document.getElementById("ref-exclusions-panel")
  const refExclusionsText = document.getElementById("ref-exclusions-text")
  const refExclusionsSave = document.getElementById("ref-exclusions-save")
  const refDiffPreview = document.getElementById("ref-diff-preview")
  const refDiffSummary = document.getElementById("ref-diff-summary")
  const refRoleProposals = document.getElementById("ref-role-proposals")
  const refDiffRows = document.getElementById("ref-diff-rows")
  const refImportApplyBtn = document.getElementById("ref-import-apply-btn")
  const refImportCancelBtn = document.getElementById("ref-import-cancel-btn")
  const refSearch = document.getElementById("ref-param-search")
  const refCount = document.getElementById("ref-param-count")
  const refRows = document.getElementById("ref-param-rows")

  let pendingImport = null
  let selectedRoleProposalKeys = new Set()

  function renderHeader() {
    const profiles = state.store.listProfiles()
    selectEl.replaceChildren()
    for (const p of profiles) {
      const opt = document.createElement("option")
      opt.value = p.id
      opt.textContent = `${p.name} (${p.id} · v${p.version})`
      selectEl.append(opt)
    }
    selectEl.value = state.activeProfileId
    limitBadge.textContent = `${profiles.length} / ${state.store.maxProfiles} profils`
    delBtn.disabled = profiles.length <= 1
  }

  function renderProfileDetails() {
    const profile = state.store.getProfile(state.activeProfileId)

    identityForm.replaceChildren()
    const fields = [
      { id: "id", label: "Identifiant (snake_case)", value: profile.id, readonly: true },
      { id: "name", label: "Nom affiché", value: profile.name },
      { id: "firmware", label: "Firmware", value: profile.firmware },
      { id: "layout", label: "Layout châssis", value: profile.frame.layout },
      { id: "vtolMotors", label: "Moteurs VTOL", value: String(profile.frame.vtolMotors), type: "number" },
      { id: "qFrameClass", label: "Q_FRAME_CLASS attendu", value: String(profile.frame.qFrameClass), type: "number" },
      { id: "description", label: "Description", value: profile.description }
    ]
    for (const field of fields) {
      const wrap = document.createElement("label")
      wrap.className = "field-stack"
      wrap.textContent = field.label
      const input = document.createElement("input")
      input.type = field.type ?? "text"
      input.className = "text-input"
      input.dataset.metaField = field.id
      input.value = field.value
      if (field.readonly) input.readOnly = true
      wrap.append(input)
      identityForm.append(wrap)
    }

    sectionsToggles.replaceChildren()
    const enabledSet = new Set(profile.sectionsEnabled)
    const sections = [...state.store.getSections().sections].sort((a, b) => a.order - b.order)
    for (const sec of sections) {
      const label = document.createElement("label")
      label.className = "chip-toggle"
      const cb = document.createElement("input")
      cb.type = "checkbox"
      cb.checked = enabledSet.has(sec.id)
      cb.dataset.sectionToggle = sec.id
      const span = document.createElement("span")
      span.textContent = `${sec.id} (${sec.label})`
      label.append(cb, span)
      sectionsToggles.append(label)
    }

    markersOverrides.replaceChildren()
    for (const marker of state.store.getSections().markers) {
      const row = document.createElement("div")
      row.className = "marker-override-item"
      const name = document.createElement("strong")
      name.textContent = marker.id
      const textInput = document.createElement("input")
      textInput.type = "text"
      textInput.className = "text-input"
      textInput.dataset.markerOverrideText = marker.id
      textInput.placeholder = `Défaut : ${marker.text}`
      textInput.value = profile.markerOverrides[marker.id]?.text ?? ""
      const occSelect = document.createElement("select")
      occSelect.dataset.markerOverrideOcc = marker.id
      for (const [val, label] of [["", `Défaut (${marker.occurrence})`], ["first", "first"], ["last", "last"], ["all", "all"]]) {
        const opt = document.createElement("option")
        opt.value = val
        opt.textContent = label
        occSelect.append(opt)
      }
      occSelect.value = profile.markerOverrides[marker.id]?.occurrence ?? ""
      row.append(name, textInput, occSelect)
      markersOverrides.append(row)
    }

    rolesEditor.replaceChildren()
    for (const [roleName, binding] of Object.entries(profile.roles).sort(([a], [b]) => a.localeCompare(b))) {
      const row = document.createElement("div")
      row.className = "role-item"
      const keyEl = document.createElement("strong")
      keyEl.textContent = roleName
      const valEl = document.createElement("span")
      valEl.className = "role-badge-val"
      if (binding.kind === "instance") valEl.textContent = `${binding.message}[${binding.instance}]`
      else if (binding.kind === "channels") valEl.textContent = `${binding.message} • ${binding.channels.join(", ")}`
      else valEl.textContent = `${binding.message}[${binding.instances.join(", ")}]`
      const delBtnRole = document.createElement("button")
      delBtnRole.type = "button"
      delBtnRole.className = "btn btn-danger btn-sm"
      delBtnRole.textContent = "×"
      delBtnRole.addEventListener("click", () => {
        const nextRoles = { ...profile.roles }
        delete nextRoles[roleName]
        state.store.saveProfile({ ...profile, roles: nextRoles }, `Suppression du rôle "${roleName}".`)
        state.persist()
        state.notify()
      })
      row.append(keyEl, valEl, delBtnRole)
      rolesEditor.append(row)
    }

    changelogEl.replaceChildren()
    for (const entry of [...profile.changelog].reverse()) {
      const li = document.createElement("li")
      li.textContent = `v${entry.version} (${entry.date} • ${entry.author}) : ${entry.summary}`
      changelogEl.append(li)
    }

    renderParametersTable(profile)
  }

  function renderParametersTable(profile) {
    const query = refSearch.value.trim().toLowerCase()
    const entries = Object.entries(profile.referenceParams)
      .sort(([a], [b]) => a.localeCompare(b))
      .filter(([name]) => !query || name.toLowerCase().includes(query))

    refCount.textContent = `${entries.length} / ${Object.keys(profile.referenceParams).length} paramètres`
    refRows.replaceChildren()

    for (const [name, ref] of entries.slice(0, 250)) {
      const tr = document.createElement("tr")
      const nameTd = document.createElement("td")
      nameTd.textContent = name

      const modeTd = document.createElement("td")
      const modeSelect = document.createElement("select")
      for (const m of ["exact", "tolerance", "list", "ignore"]) {
        const opt = document.createElement("option")
        opt.value = m
        opt.textContent = m
        modeSelect.append(opt)
      }
      modeSelect.value = ref.mode

      const valTd = document.createElement("td")
      valTd.textContent = referenceText(ref)

      const editTd = document.createElement("td")
      const saveParamBtn = document.createElement("button")
      saveParamBtn.type = "button"
      saveParamBtn.className = "btn btn-secondary btn-sm"
      saveParamBtn.textContent = "Modifier"

      saveParamBtn.addEventListener("click", async () => {
        const mode = modeSelect.value
        let nextRef
        if (mode === "ignore") {
          nextRef = { mode: "ignore" }
        } else if (mode === "exact") {
          const defaultVal = String(ref.mode === "ignore" ? 0 : ref.mode === "list" ? ref.values[0] : ref.value)
          const res = await openFormModal({
            title: `Paramètre ${name} (exact)`,
            fields: [{
              name: "value",
              label: "Valeur exacte",
              type: "number",
              value: defaultVal,
              required: true,
              validate: (v) => (Number.isFinite(Number(v)) ? null : "Valeur numérique requise.")
            }]
          })
          if (!res) { modeSelect.value = ref.mode; return }
          nextRef = { mode: "exact", value: Number(res.value) }
        } else if (mode === "list") {
          const current = ref.mode === "list" ? ref.values.join(",") : String(ref.mode === "ignore" ? 0 : ref.value)
          const res = await openFormModal({
            title: `Paramètre ${name} (liste)`,
            fields: [{
              name: "values",
              label: "Valeurs autorisées (séparées par virgules)",
              value: current,
              required: true,
              validate: (v) => {
                const parsed = v.split(",").map((s) => Number(s.trim())).filter(Number.isFinite)
                return parsed.length > 0 ? null : "Au moins une valeur numérique est requise."
              }
            }]
          })
          if (!res) { modeSelect.value = ref.mode; return }
          const values = res.values.split(",").map((s) => Number(s.trim())).filter(Number.isFinite)
          nextRef = { mode: "list", values: [...new Set(values)] }
        } else {
          const baseDefault = String(ref.mode === "tolerance" || ref.mode === "exact" ? ref.value : 0)
          const tolDefault = ref.mode === "tolerance"
            ? (typeof ref.tol === "number" ? String(ref.tol) : `${ref.tol.relativePercent}%`)
            : "0.05"
          const res = await openFormModal({
            title: `Paramètre ${name} (tolérance)`,
            fields: [
              {
                name: "value",
                label: "Valeur nominale",
                type: "number",
                value: baseDefault,
                required: true,
                validate: (v) => (Number.isFinite(Number(v)) ? null : "Valeur numérique requise.")
              },
              {
                name: "tol",
                label: "Tolérance (absolue ex: 0.05 ou relative ex: 5%)",
                value: tolDefault,
                required: true,
                validate: (v) => {
                  const t = v.endsWith("%") ? Number(v.slice(0, -1)) : Number(v)
                  return Number.isFinite(t) && t >= 0 ? null : "Tolérance positive attendue."
                }
              }
            ]
          })
          if (!res) { modeSelect.value = ref.mode; return }
          const value = Number(res.value)
          const tol = res.tol.endsWith("%")
            ? { relativePercent: Number(res.tol.slice(0, -1)) }
            : Number(res.tol)
          nextRef = { mode: "tolerance", value, tol }
        }
        const latest = state.store.getProfile(profile.id)
        latest.referenceParams[name] = nextRef
        state.store.saveProfile(latest, `Modification du mode de comparaison pour ${name} (${nextRef.mode}).`)
        state.persist()
        state.notify()
      })

      modeSelect.addEventListener("change", () => saveParamBtn.click())
      modeTd.append(modeSelect)
      editTd.append(saveParamBtn)
      tr.append(nameTd, modeTd, valTd, editTd)
      refRows.append(tr)
    }

    if (entries.length > 250) {
      const tr = document.createElement("tr")
      const td = document.createElement("td")
      td.colSpan = 4
      td.className = "muted-text"
      td.textContent = `Affichage limité aux 250 premiers résultats (${entries.length} correspondances). Affinez votre recherche.`
      tr.append(td)
      refRows.append(tr)
    }
  }

  saveMetaBtn.addEventListener("click", () => {
    try {
      const profile = state.store.getProfile(state.activeProfileId)
      const val = (id) => identityForm.querySelector(`[data-meta-field="${id}"]`)?.value ?? ""
      const nextSections = [...sectionsToggles.querySelectorAll("[data-section-toggle]")]
        .filter((el) => el.checked)
        .map((el) => el.dataset.sectionToggle)
      const nextOverrides = {}
      for (const marker of state.store.getSections().markers) {
        const text = markersOverrides.querySelector(`[data-marker-override-text="${marker.id}"]`)?.value.trim() ?? ""
        const occ = markersOverrides.querySelector(`[data-marker-override-occ="${marker.id}"]`)?.value ?? ""
        if (text || occ) {
          nextOverrides[marker.id] = {
            ...(text ? { text } : {}),
            ...(occ ? { occurrence: occ } : {})
          }
        }
      }
      const updated = {
        ...profile,
        name: val("name").trim(),
        firmware: val("firmware").trim(),
        description: val("description").trim(),
        frame: {
          vtolMotors: Number(val("vtolMotors")),
          layout: val("layout").trim(),
          qFrameClass: Number(val("qFrameClass"))
        },
        sectionsEnabled: nextSections,
        markerOverrides: nextOverrides
      }
      state.store.saveProfile(updated, "Mise à jour identité, sections et repères.")
      state.persist()
      state.notify()
      showToast("Profil mis à jour.")
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), true)
    }
  })

  addRoleBtn.addEventListener("click", () => {
    try {
      const profile = state.store.getProfile(state.activeProfileId)
      const name = newRoleName.value.trim()
      const kind = newRoleKind.value
      const message = newRoleMsg.value.trim()
      const rawTarget = newRoleTarget.value.trim()
      if (!/^[a-z][a-z0-9_]*$/.test(name)) throw new Error("Nom de rôle en snake_case requis.")
      if (!message) throw new Error("Message DataFlash requis.")
      let binding
      if (kind === "instance") {
        const instance = Number(rawTarget)
        if (!Number.isInteger(instance) || instance < 0) throw new Error("Numéro d'instance entier >= 0 requis.")
        binding = { kind: "instance", message, instance }
      } else if (kind === "channels") {
        const channels = rawTarget.split(",").map((s) => s.trim()).filter(Boolean)
        if (channels.length === 0) throw new Error("Canaux requis (ex: C5,C7).")
        binding = { kind: "channels", message, instance: null, channels }
      } else {
        const instances = rawTarget.split(",").map((s) => Number(s.trim())).filter((n) => Number.isInteger(n) && n >= 0)
        if (instances.length === 0) throw new Error("Liste d'instances requise (ex: 4,5,6,7).")
        binding = { kind: "instances", message, instances }
      }
      const nextRoles = { ...profile.roles, [name]: binding }
      state.store.saveProfile({ ...profile, roles: nextRoles }, `Définition du rôle "${name}".`)
      newRoleName.value = ""
      newRoleTarget.value = ""
      state.persist()
      state.notify()
      showToast(`Rôle "${name}" enregistré.`)
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), true)
    }
  })

  selectEl.addEventListener("change", () => state.setActiveProfileId(selectEl.value))

  newBtn.addEventListener("click", async () => {
    try {
      const res = await openFormModal({
        title: "Nouveau profil drone",
        subtitle: "Crée un profil indépendant (identifiant snake_case).",
        fields: [
          { name: "id", label: "Identifiant (snake_case)", placeholder: "ex: vtol_custom", required: true },
          { name: "name", label: "Nom affiché", placeholder: "ex: VTOL Custom CAN", required: true }
        ],
        submitLabel: "Créer"
      })
      if (!res) return
      const created = state.store.createProfile({
        id: res.id,
        name: res.name,
        description: "Nouveau profil personnalisé.",
        frame: { vtolMotors: 4, layout: "quad_x", qFrameClass: 1 },
        firmware: "ArduPlane 4.5.7",
        version: 1,
        changelog: [{ version: 1, date: new Date().toISOString().slice(0, 10), author: "Utilisateur", summary: "Création du profil." }],
        roles: {},
        sectionsEnabled: [...state.store.knownSectionIds()],
        markerOverrides: {},
        criteria: [],
        referenceParams: {}
      })
      state.activeProfileId = created.id
      state.persist()
      state.notify()
      showToast(`Profil "${created.name}" créé.`)
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), true)
    }
  })

  dupBtn.addEventListener("click", async () => {
    try {
      const current = state.store.getProfile(state.activeProfileId)
      const res = await openFormModal({
        title: `Dupliquer "${current.name}"`,
        fields: [
          { name: "id", label: "Identifiant de la copie", value: `${current.id}_copy`, required: true },
          { name: "name", label: "Nom affiché", value: `${current.name} (copie)`, required: true }
        ],
        submitLabel: "Dupliquer"
      })
      if (!res) return
      const dup = state.store.duplicateProfile(current.id, res.id, res.name)
      state.activeProfileId = dup.id
      state.persist()
      state.notify()
      showToast(`Profil "${dup.name}" dupliqué.`)
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), true)
    }
  })

  renameBtn.addEventListener("click", async () => {
    try {
      const current = state.store.getProfile(state.activeProfileId)
      const res = await openFormModal({
        title: "Renommer le profil",
        fields: [{ name: "name", label: "Nouveau nom", value: current.name, required: true }],
        submitLabel: "Renommer"
      })
      if (!res || res.name === current.name) return
      state.store.saveProfile({ ...current, name: res.name }, `Renommage en "${res.name}".`)
      state.persist()
      state.notify()
      showToast(`Profil renommé en "${res.name}".`)
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), true)
    }
  })

  delBtn.addEventListener("click", async () => {
    try {
      const current = state.store.getProfile(state.activeProfileId)
      const ok = await openConfirmModal({
        title: "Supprimer le profil",
        message: `Supprimer définitivement le profil "${current.name}" (${current.id}) ?`,
        confirmLabel: "Supprimer",
        danger: true
      })
      if (!ok) return
      state.store.deleteProfile(current.id)
      state.activeProfileId = state.store.listProfiles()[0].id
      state.persist()
      state.notify()
      showToast(`Profil "${current.name}" supprimé.`)
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), true)
    }
  })

  exportBtn.addEventListener("click", () => {
    const profile = state.store.getProfile(state.activeProfileId)
    downloadTextFile(`${profile.id}.json`, state.store.exportProfileJson(profile.id), "application/json;charset=utf-8")
  })
  resetBtn.addEventListener("click", async () => {
    const ok = await openConfirmModal({
      title: "Réinitialiser la configuration locale",
      message: "Effacer les modifications locales et recharger les profils/métriques d'origine ?",
      confirmLabel: "Réinitialiser",
      danger: true
    })
    if (ok) state.resetToDefaults()
  })
  importBtn.addEventListener("click", () => importFile.click())
  importFile.addEventListener("change", async () => {
    const file = importFile.files?.[0]
    if (!file) return
    try {
      const imported = state.store.importProfileJson(await file.text(), file.name)
      state.activeProfileId = imported.id
      state.persist()
      state.notify()
      showToast(`Profil "${imported.name}" importé.`)
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), true)
    } finally {
      importFile.value = ""
    }
  })

  packExportBtn?.addEventListener("click", () => {
    const today = new Date().toISOString().slice(0, 10)
    downloadTextFile(
      `fastlog_pack_equipe_${today}.json`,
      state.store.exportWorkspacePackJson(state.activeProfileId),
      "application/json;charset=utf-8"
    )
    showToast("Pack d’équipe complet exporté (profils, critères, métriques, exclusions).")
  })

  packImportBtn?.addEventListener("click", () => packImportFile?.click())
  packImportFile?.addEventListener("change", async () => {
    const file = packImportFile.files?.[0]
    if (!file) return
    try {
      const summary = state.store.importWorkspacePackJson(await file.text(), file.name)
      state.activeProfileId = summary.activeProfileId
      state.persist()
      state.notify()
      showToast(`Pack importé : ${summary.profileCount} profil(s) et ${summary.metricCount} métriques chargés.`)
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), true)
    } finally {
      packImportFile.value = ""
    }
  })

  refExclusionsBtn.addEventListener("click", () => {
    refExclusionsPanel.hidden = !refExclusionsPanel.hidden
    refExclusionsText.value = state.store.getExclusions().flatMap((e) => e.patterns).join(", ")
  })
  refExclusionsSave.addEventListener("click", () => {
    const patterns = refExclusionsText.value.split(",").map((s) => s.trim()).filter(Boolean)
    state.store.setExclusions([{ id: "custom", patterns, reason: "Exclusions personnalisées" }])
    state.persist()
    refExclusionsPanel.hidden = true
    showToast(`${patterns.length} motif(s) d'exclusion enregistrés.`)
  })

  refImportBtn.addEventListener("click", () => refImportFile.click())
  refImportFile.addEventListener("change", async () => {
    const file = refImportFile.files?.[0]
    if (!file) return
    try {
      let flatParams = {}
      const lower = file.name.toLowerCase()
      if (lower.endsWith(".bin")) {
        const parsed = await workerClient.parseOwned(file.name, await file.arrayBuffer())
        if (!parsed.hasParameterMessage) throw new Error("Ce fichier .bin ne contient pas de bloc PARM.")
        flatParams = parsed.parameters
      } else {
        const format = lower.endsWith(".params") ? "qgroundcontrol" : "mission-planner"
        const multi = parseParameterFile(await file.text(), format)
        const refsFromFile = toParameterReferences(multi)
        prepareImportDiff(file.name, refsFromFile, Object.fromEntries(
          Object.entries(multi).map(([k, vals]) => [k, vals[0]])
        ))
        return
      }
      const refsFromBin = Object.fromEntries(
        Object.entries(flatParams).map(([k, v]) => [k, { mode: "exact", value: v }])
      )
      prepareImportDiff(file.name, refsFromBin, flatParams)
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), true)
    } finally {
      refImportFile.value = ""
    }
  })

  function prepareImportDiff(fileName, rawRefs, numericMap) {
    const profile = state.store.getProfile(state.activeProfileId)
    const exclusions = state.store.getExclusions()
    const nextRefs = {}
    for (const [name, ref] of Object.entries(rawRefs)) {
      nextRefs[name] = matchesGlobList(name, exclusions) ? { mode: "ignore" } : ref
    }

    const diffs = []
    for (const [name, nextVal] of Object.entries(nextRefs)) {
      const prev = profile.referenceParams[name]
      if (!prev) {
        diffs.push({ name, kind: "AJOUTÉ", prev: "—", next: referenceText(nextVal) })
      } else if (referenceText(prev) !== referenceText(nextVal)) {
        diffs.push({ name, kind: "MODIFIÉ", prev: referenceText(prev), next: referenceText(nextVal) })
      }
    }
    for (const [name, prev] of Object.entries(profile.referenceParams)) {
      if (!Object.hasOwn(nextRefs, name)) {
        diffs.push({ name, kind: "SUPPRIMÉ", prev: referenceText(prev), next: "—" })
      }
    }

    const proposal = deriveRolesFromParameters(numericMap)
    selectedRoleProposalKeys = new Set(Object.keys(proposal.roles))
    pendingImport = { fileName, nextRefs, proposal }

    const added = diffs.filter((d) => d.kind === "AJOUTÉ").length
    const modified = diffs.filter((d) => d.kind === "MODIFIÉ").length
    const removed = diffs.filter((d) => d.kind === "SUPPRIMÉ").length
    refDiffSummary.textContent = `${fileName} : ${Object.keys(nextRefs).length} paramètres • ${added} ajoutés • ${modified} modifiés • ${removed} supprimés.`

    refRoleProposals.replaceChildren()
    for (const [roleName, binding] of Object.entries(proposal.roles)) {
      const label = document.createElement("label")
      label.className = "chip-toggle"
      const cb = document.createElement("input")
      cb.type = "checkbox"
      cb.checked = true
      cb.addEventListener("change", () => {
        if (cb.checked) selectedRoleProposalKeys.add(roleName)
        else selectedRoleProposalKeys.delete(roleName)
      })
      const desc = binding.kind === "instance"
        ? `${binding.message}[${binding.instance}]`
        : binding.kind === "channels"
          ? `${binding.channels.join(",")}`
          : `${binding.message}[${binding.instances.join(",")}]`
      const span = document.createElement("span")
      span.textContent = `${roleName} → ${desc}`
      label.append(cb, span)
      refRoleProposals.append(label)
    }

    refDiffRows.replaceChildren()
    for (const diff of diffs.slice(0, 120)) {
      const tr = document.createElement("tr")
      const nameTd = document.createElement("td")
      nameTd.textContent = diff.name
      const kindTd = document.createElement("td")
      const badge = document.createElement("span")
      badge.className = statusClass(diff.kind === "AJOUTÉ" ? "OK" : diff.kind === "MODIFIÉ" ? "WARN" : "ALERT")
      badge.textContent = diff.kind
      kindTd.append(badge)
      const prevTd = document.createElement("td")
      prevTd.textContent = diff.prev
      const nextTd = document.createElement("td")
      nextTd.textContent = diff.next
      tr.append(nameTd, kindTd, prevTd, nextTd)
      refDiffRows.append(tr)
    }
    refDiffPreview.hidden = false
  }

  refImportCancelBtn.addEventListener("click", () => {
    pendingImport = null
    refDiffPreview.hidden = true
  })

  refImportApplyBtn.addEventListener("click", () => {
    if (!pendingImport) return
    try {
      const profile = state.store.getProfile(state.activeProfileId)
      const nextRoles = { ...profile.roles }
      for (const key of selectedRoleProposalKeys) {
        if (pendingImport.proposal.roles[key]) {
          nextRoles[key] = pendingImport.proposal.roles[key]
        }
      }
      state.store.saveProfile(
        {
          ...profile,
          roles: nextRoles,
          referenceParams: pendingImport.nextRefs
        },
        `Import paramètres de référence depuis ${pendingImport.fileName} (+${selectedRoleProposalKeys.size} rôles).`
      )
      pendingImport = null
      refDiffPreview.hidden = true
      state.persist()
      state.notify()
      showToast("Paramètres de référence et rôles appliqués au profil.")
    } catch (error) {
      showToast(error instanceof Error ? error.message : String(error), true)
    }
  })

  refSearch.addEventListener("input", () => renderParametersTable(state.store.getProfile(state.activeProfileId)))

  state.onChange(() => {
    renderHeader()
    renderProfileDetails()
  })

  renderHeader()
  renderProfileDetails()
}
