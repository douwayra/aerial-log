(() => {
    const STORAGE_KEY = "fastlog.droneProfiles.v1"
    const utils = window.FastLogProfileUtils
    const elements = {
        select: document.getElementById("fastlog-profile-select"),
        name: document.getElementById("fastlog-profile-name"),
        search: document.getElementById("fastlog-param-search"),
        rows: document.getElementById("fastlog-profile-rows"),
        count: document.getElementById("fastlog-param-count"),
        status: document.getElementById("fastlog-profile-status"),
        create: document.getElementById("fastlog-new-profile"),
        import: document.getElementById("fastlog-profile-import"),
        newName: document.getElementById("fastlog-new-param-name"),
        newValue: document.getElementById("fastlog-new-param-value")
    }

    let store = { profiles: [], selectedId: null }
    let defaultParameters = {}
    let storageError = null

    try {
        const saved = localStorage.getItem(STORAGE_KEY)
        if (saved) {
            const parsed = JSON.parse(saved)
            if (!parsed || !Array.isArray(parsed.profiles)) throw new Error("Format de profils invalide.")
            store = {
                profiles: parsed.profiles.filter((profile) =>
                    profile &&
                    typeof profile.id === "string" &&
                    typeof profile.name === "string" &&
                    profile.params &&
                    typeof profile.params === "object" &&
                    !Array.isArray(profile.params)
                ),
                selectedId: typeof parsed.selectedId === "string" ? parsed.selectedId : null
            }
        }
    } catch (error) {
        storageError = error
    }

    const activeProfile = () => store.profiles.find((profile) => profile.id === store.selectedId) || null

    function showStatus(message, isError) {
        elements.status.textContent = message
        elements.status.classList.toggle("error", Boolean(isError))
    }

    function saveStore() {
        if (storageError) throw storageError
        localStorage.setItem(STORAGE_KEY, JSON.stringify(store))
    }

    function applyActiveProfile() {
        const profile = activeProfile()
        if (typeof window.setFastLogReferenceParams === "function") {
            window.setFastLogReferenceParams(profile ? profile.params : {})
        }
    }

    function profileId() {
        return typeof crypto.randomUUID === "function"
            ? crypto.randomUUID()
            : `${Date.now()}-${Math.random().toString(36).slice(2)}`
    }

    function copyParameters(parameters) {
        return Object.fromEntries(Object.entries(parameters).map(([name, value]) => [
            name,
            Array.isArray(value) ? [...value] : value
        ]))
    }

    function updateCreateButton() {
        const selected = activeProfile()
        const hasSelectedParameters = selected && Object.keys(selected.params).length > 0
        elements.create.disabled = Boolean(storageError) || (!hasSelectedParameters && !Object.keys(defaultParameters).length)
    }

    function saveAndApply(message) {
        try {
            applyActiveProfile()
            saveStore()
            showStatus(message, false)
        } catch (error) {
            showStatus(`Impossible d’enregistrer les profils : ${error.message}`, true)
        }
    }

    function render() {
        const selected = activeProfile()
        const search = elements.search.value.trim().toLowerCase()
        elements.select.replaceChildren()
        updateCreateButton()

        for (const profile of store.profiles) {
            const option = document.createElement("option")
            option.value = profile.id
            option.textContent = profile.name
            elements.select.appendChild(option)
        }

        if (selected) {
            elements.select.value = selected.id
            elements.name.value = selected.name
        } else {
            elements.name.value = ""
        }

        elements.rows.replaceChildren()
        if (!selected) {
            elements.count.textContent = "Aucun profil sélectionné."
            return
        }

        const entries = Object.entries(selected.params)
            .sort(([left], [right]) => left.localeCompare(right))
            .filter(([name, value]) => `${name} ${Array.isArray(value) ? value.join(",") : value}`.toLowerCase().includes(search))

        elements.count.textContent = `${entries.length} paramètre(s) affiché(s) sur ${Object.keys(selected.params).length}.`
        for (const [name, value] of entries) {
            const row = document.createElement("tr")
            const nameCell = document.createElement("td")
            const valueCell = document.createElement("td")
            const actionCell = document.createElement("td")
            const input = document.createElement("input")
            const remove = document.createElement("button")

            nameCell.textContent = name
            input.type = "text"
            input.value = Array.isArray(value) ? value.join(", ") : value
            input.setAttribute("aria-label", `Valeur de ${name}`)
            input.addEventListener("change", () => {
                try {
                    selected.params[name] = utils.parseParameterValues(input.value)
                    saveAndApply("Profil enregistré localement.")
                } catch (error) {
                    showStatus(error.message, true)
                }
            })
            remove.type = "button"
            remove.textContent = "Supprimer"
            remove.addEventListener("click", () => {
                delete selected.params[name]
                saveAndApply("Paramètre supprimé du profil.")
                render()
            })

            valueCell.appendChild(input)
            actionCell.appendChild(remove)
            row.append(nameCell, valueCell, actionCell)
            elements.rows.appendChild(row)
        }
    }

    function seedDefaultProfile(parameters) {
        defaultParameters = copyParameters(parameters)
        if (store.profiles.length) {
            let migrated = false
            if (Object.keys(defaultParameters).length) {
                for (const profile of store.profiles) {
                    if (Object.keys(profile.params).length === 0) {
                        profile.params = copyParameters(defaultParameters)
                        migrated = true
                    }
                }
            }
            if (!activeProfile()) store.selectedId = store.profiles[0].id
            if (migrated) {
                saveAndApply("Profils vides complétés avec les paramètres de référence. Modifiez les valeurs pour chaque drone.")
                render()
            } else {
                applyActiveProfile()
            }
            return
        }

        store.profiles.push({
            id: "s330-companion",
            name: "S330 Companion",
            params: copyParameters(defaultParameters)
        })
        store.selectedId = "s330-companion"
        saveAndApply("Profil S330 Companion créé à partir des références intégrées.")
        render()
    }

    elements.select.addEventListener("change", () => {
        store.selectedId = elements.select.value
        saveAndApply("Profil drone sélectionné.")
        render()
    })

    elements.name.addEventListener("change", () => {
        const profile = activeProfile()
        const name = elements.name.value.trim()
        if (!profile || !name) {
            showStatus("Le nom du profil ne peut pas être vide.", true)
            render()
            return
        }
        profile.name = name
        saveAndApply("Nom du profil enregistré.")
        render()
    })

    document.getElementById("fastlog-new-profile").addEventListener("click", () => {
        const source = activeProfile()
        const params = source && Object.keys(source.params).length
            ? copyParameters(source.params)
            : copyParameters(defaultParameters)
        if (!Object.keys(params).length) {
            showStatus("Les paramètres de référence sont encore en cours de chargement.", true)
            return
        }
        const profile = { id: profileId(), name: "Nouveau drone", params }
        store.profiles.push(profile)
        store.selectedId = profile.id
        saveAndApply("Profil créé avec les paramètres du profil précédent. Modifiez les valeurs pour ce drone.")
        render()
    })

    document.getElementById("fastlog-import-profile").addEventListener("click", () => elements.import.click())
    elements.import.addEventListener("change", async () => {
        const file = elements.import.files[0]
        if (!file) return

        try {
            const parameters = utils.parseParameterFile(await file.text())
            if (!Object.keys(parameters).length) throw new Error("Le fichier ne contient aucun paramètre.")
            const name = file.name.replace(/\.(param|parm)$/i, "").trim() || "Profil importé"
            const profile = { id: profileId(), name, params: parameters }
            store.profiles.push(profile)
            store.selectedId = profile.id
            saveAndApply("Profil importé et enregistré localement.")
            render()
        } catch (error) {
            showStatus(`Import impossible : ${error.message}`, true)
        } finally {
            elements.import.value = ""
        }
    })

    document.getElementById("fastlog-export-profile").addEventListener("click", () => {
        const profile = activeProfile()
        if (!profile) {
            showStatus("Sélectionnez un profil à exporter.", true)
            return
        }

        try {
            const content = utils.serializeParameterFile(profile.params)
            const blob = new Blob([content], { type: "text/plain;charset=utf-8" })
            const url = URL.createObjectURL(blob)
            const link = document.createElement("a")
            link.href = url
            link.download = `${profile.name.replace(/[<>:"/\\|?*]/g, "_")}.param`
            link.click()
            URL.revokeObjectURL(url)
            showStatus("Fichier .param exporté.", false)
        } catch (error) {
            showStatus(`Export impossible : ${error.message}`, true)
        }
    })

    document.getElementById("fastlog-delete-profile").addEventListener("click", () => {
        const profile = activeProfile()
        if (!profile) return
        store.profiles = store.profiles.filter((item) => item.id !== profile.id)
        store.selectedId = store.profiles[0] ? store.profiles[0].id : null
        saveAndApply("Profil supprimé.")
        render()
    })

    document.getElementById("fastlog-add-param").addEventListener("click", () => {
        const profile = activeProfile()
        const name = elements.newName.value.trim()
        if (!profile) {
            showStatus("Créez ou sélectionnez d’abord un profil.", true)
            return
        }
        if (Object.prototype.hasOwnProperty.call(profile.params, name)) {
            showStatus(`Le paramètre ${name} existe déjà dans ce profil.`, true)
            return
        }
        try {
            const value = utils.parseParameterValues(elements.newValue.value)
            utils.serializeParameterFile({ ...profile.params, [name]: value })
            profile.params[name] = value
            elements.newName.value = ""
            elements.newValue.value = ""
            saveAndApply("Paramètre ajouté et enregistré.")
            render()
        } catch (error) {
            showStatus(error.message, true)
        }
    })

    elements.search.addEventListener("input", render)
    render()
    if (storageError) {
        showStatus(`Profils locaux illisibles : ${storageError.message}`, true)
    } else if (activeProfile()) {
        applyActiveProfile()
        showStatus("Profils enregistrés dans ce navigateur.", false)
    }

    window.FastLogProfileManager = { seedDefaultProfile, getActiveProfile: activeProfile, applyActiveProfile, showStatus }
})()
