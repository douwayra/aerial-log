(function (root) {
    'use strict'

    const HIDDEN_SYSTEM_SECTIONS = [
        { id: 'temperature', label: 'Température' },
        { id: 'cpu', label: 'CPU / Mémoire' },
        { id: 'stack', label: 'Pile (STAK)' },
        { id: 'data_rates', label: 'Débits (Data Rates)' },
        { id: 'log_stats', label: 'Stats du log (DSF)' },
        { id: 'waypoints', label: 'Mission / Waypoints' },
        { id: 'files', label: 'Fichiers embarqués' },
        { id: 'clock_drift', label: 'Dérive horloge' }
    ]

    let currentFileMeta = { name: null, size: 0 }
    let lastLogBuffer = null
    let lastContext = null
    let currentDataModel = null
    let currentPresetId = 'standard'
    let customParamPatternsText = null

    function setCurrentFileMeta(file) {
        if (file) {
            currentFileMeta = { name: file.name || null, size: file.size || 0 }
        }
    }

    function getActiveFilter() {
        const dm = window.ComplianceDataModel
        const preset = dm.DEFAULT_FILTER_PRESETS[currentPresetId] || dm.DEFAULT_FILTER_PRESETS.standard
        const clone = {
            ...preset,
            hardware: [...preset.hardware],
            parameters: [...preset.parameters],
            flightHealth: [...preset.flightHealth],
            system: [...preset.system],
            window: { ...preset.window }
        }
        if (customParamPatternsText !== null) {
            clone.parameters = customParamPatternsText
                .split(/[\n,;]+/)
                .map((s) => s.trim())
                .filter(Boolean)
        }
        return clone
    }

    function getTempUnmaskedSections() {
        const selected = []
        for (const sec of HIDDEN_SYSTEM_SECTIONS) {
            const cb = document.getElementById('unmask_' + sec.id)
            if (cb && cb.checked) {
                selected.push(sec.id)
            }
        }
        return selected
    }

    function getWindowOverrideFromUI() {
        const typeEl = document.getElementById('filter-window-type')
        const modeEl = document.getElementById('filter-window-mode')
        const startEl = document.getElementById('filter-window-start')
        const endEl = document.getElementById('filter-window-end')
        const type = typeEl ? typeEl.value : 'armed'
        const cfg = { type }
        if (type === 'flight_mode' && modeEl && modeEl.value) {
            cfg.modeName = modeEl.value
        } else if (type === 'range') {
            const s = startEl ? parseFloat(startEl.value) : NaN
            const e = endEl ? parseFloat(endEl.value) : NaN
            if (!Number.isNaN(s) && !Number.isNaN(e)) {
                cfg.startSec = s
                cfg.endSec = e
            }
        }
        return cfg
    }

    function updateWindowInputsVisibility() {
        const typeEl = document.getElementById('filter-window-type')
        const modeWrap = document.getElementById('filter-window-mode-wrap')
        const rangeWrap = document.getElementById('filter-window-range-wrap')
        if (!typeEl) return
        if (modeWrap) modeWrap.hidden = typeEl.value !== 'flight_mode'
        if (rangeWrap) rangeWrap.hidden = typeEl.value !== 'range'
    }

    function updateFilterModifiedBadge(tempUnmasked) {
        const badge = document.getElementById('filter-modified-badge')
        if (badge) {
            const show = Array.isArray(tempUnmasked) && tempUnmasked.length > 0
            badge.hidden = !show
            badge.style.display = show ? 'inline-block' : 'none'
        }
    }

    function initFilterUI() {
        const host = document.getElementById('compliance-filter-bar')
        if (!host) return

        const dm = window.ComplianceDataModel
        const presetsOptions = Object.values(dm.DEFAULT_FILTER_PRESETS)
            .map((p) => `<option value="${p.id}">${p.label}</option>`)
            .join('')

        const unmaskChecks = HIDDEN_SYSTEM_SECTIONS.map((s) =>
            `<label class="unmask-section-option"><input type="checkbox" id="unmask_${s.id}" class="unmask-section-cb"> ${s.label}</label>`
        ).join('')

        host.innerHTML = `
            <div style="display:flex; flex-wrap:wrap; gap:10px; align-items:center;">
                <div>
                    <strong>Filtre d'analyse :</strong>
                    <select id="filter-preset-select" style="margin-left:6px; padding:3px 6px;">${presetsOptions}</select>
                    <span id="filter-modified-badge" hidden style="display:none; margin-left:8px; padding:2px 8px; background:#fff8c5; border:1px solid #d4a72c; color:#633c01; border-radius:4px; font-weight:700;">FILTRE MODIFIÉ</span>
                </div>
                <div>
                    <button id="reapply-filter-btn" type="button" disabled style="padding:4px 10px;">Réappliquer sur le log</button>
                    <button id="export-filtered-json-btn" type="button" disabled style="padding:4px 10px; margin-left:6px;">Exporter JSON filtré</button>
                </div>
            </div>
            <div style="margin-top:8px; display:flex; flex-wrap:wrap; gap:12px; align-items:center;">
                <label><strong>Paramètres (noms ou préfixes *) :</strong>
                    <input id="filter-param-patterns" type="text" style="width:430px; margin-left:4px; padding:2px 6px;" value="${dm.DEFAULT_FILTER_PRESETS.standard.parameters.join(', ')}">
                </label>
            </div>
            <div style="margin-top:8px; display:flex; flex-wrap:wrap; gap:10px; align-items:center;">
                <label><strong>Fenêtre de vol :</strong>
                    <select id="filter-window-type" style="margin-left:4px; padding:2px 6px;">
                        <option value="armed">Armé (1er armement → dernier désarmement)</option>
                        <option value="flight_mode">Par mode de vol</option>
                        <option value="range">Plage temporelle (s)</option>
                        <option value="full">Log complet</option>
                    </select>
                </label>
                <span id="filter-window-mode-wrap" hidden>
                    Mode : <select id="filter-window-mode" style="padding:2px 6px;"></select>
                </span>
                <span id="filter-window-range-wrap" hidden>
                    Début (s) : <input id="filter-window-start" type="number" step="0.1" style="width:75px;">
                    Fin (s) : <input id="filter-window-end" type="number" step="0.1" style="width:75px;">
                </span>
            </div>
            <div style="margin-top:8px;">
                <strong>Afficher temporairement une section masquée :</strong>
                <div class="unmask-section-options">${unmaskChecks}</div>
            </div>
        `

        const presetSel = document.getElementById('filter-preset-select')
        const paramInput = document.getElementById('filter-param-patterns')
        const winType = document.getElementById('filter-window-type')
        const reapplyBtn = document.getElementById('reapply-filter-btn')
        const exportBtn = document.getElementById('export-filtered-json-btn')

        presetSel.addEventListener('change', () => {
            currentPresetId = presetSel.value
            const p = dm.DEFAULT_FILTER_PRESETS[currentPresetId]
            customParamPatternsText = null
            paramInput.value = p ? p.parameters.join(', ') : ''
            if (lastLogBuffer && lastContext) {
                reapplyOnLoadedLog()
            }
        })

        paramInput.addEventListener('change', () => {
            customParamPatternsText = paramInput.value
        })

        winType.addEventListener('change', () => {
            updateWindowInputsVisibility()
            if (lastLogBuffer && lastContext && winType.value !== 'range') {
                reapplyOnLoadedLog()
            }
        })

        const modeSel = document.getElementById('filter-window-mode')
        if (modeSel) {
            modeSel.addEventListener('change', () => {
                if (lastLogBuffer && lastContext && winType.value === 'flight_mode') {
                    reapplyOnLoadedLog()
                }
            })
        }

        host.querySelectorAll('.unmask-section-cb').forEach((cb) => {
            cb.addEventListener('change', () => {
                updateFilterModifiedBadge(getTempUnmaskedSections())
                if (lastLogBuffer && lastContext) {
                    reapplyOnLoadedLog()
                }
            })
        })

        reapplyBtn.addEventListener('click', () => {
            customParamPatternsText = paramInput.value
            reapplyOnLoadedLog()
        })

        exportBtn.addEventListener('click', exportFilteredJson)
    }

    function exportFilteredJson() {
        if (!currentDataModel) return
        const baseName = (currentDataModel.meta.fileName || 'rapport').replace(/\.bin$/i, '')
        const json = JSON.stringify(currentDataModel, null, 2)
        const blob = new Blob([json], { type: 'application/json;charset=utf-8' })
        if (typeof saveAs === 'function') {
            saveAs(blob, baseName + '_filtered_model.json')
        }
    }

    function formatNum(val, digits) {
        if (val == null || Number.isNaN(val)) return 'N/A'
        return Number(val).toFixed(digits != null ? digits : 2)
    }

    function renderDataModelSummary(model) {
        const container = document.getElementById('compliance-summary')
        if (!container) return
        container.hidden = false

        const warningsHtml = model.meta.warnings.length > 0
            ? `<div style="padding:8px 10px; margin-bottom:10px; background:#fff8c5; border:1px solid #d4a72c; border-radius:4px;"><strong>Avertissements :</strong><ul>${model.meta.warnings.map((w) => `<li>${escapeHtml(w)}</li>`).join('')}</ul></div>`
            : ''

        const modBadge = model.meta.filterModified
            ? `<span style="padding:2px 8px; background:#fff8c5; border:1px solid #d4a72c; color:#633c01; border-radius:4px; font-weight:700;">FILTRE MODIFIÉ (${escapeHtml(model.meta.hiddenSectionsShown.join(', '))})</span>`
            : `<span style="padding:2px 8px; background:#dafbe1; border:1px solid #2da44e; color:#116329; border-radius:4px; font-weight:600;">Conforme au filtre du profil</span>`

        const winSegments = (model.window.segments || []).map(([s, e]) => `[${s.toFixed(1)}s → ${e.toFixed(1)}s]`).join(', ') || 'Aucune'

        // Flight health summary rows
        const fh = model.flightHealth || {}
        const fhRows = []
        if (fh.vibe) {
            fhRows.push(`<tr><td>Vibrations (VIBE)</td><td>Max X=${formatNum(fh.vibe.maxVibeX)} / Y=${formatNum(fh.vibe.maxVibeY)} / Z=${formatNum(fh.vibe.maxVibeZ)} m/s² ; ΔClip=${formatNum(fh.vibe.maxClipIncrease, 0)}</td></tr>`)
        }
        if (fh.gps) {
            fhRows.push(`<tr><td>GPS</td><td>Fix min=${formatNum(fh.gps.minStatus, 0)} ; Satellites min=${formatNum(fh.gps.minNSats, 0)} ; HDOP max=${formatNum(fh.gps.maxHDop)}</td></tr>`)
        }
        if (fh.bat) {
            fhRows.push(`<tr><td>Batterie (BAT)</td><td>Tension min=${formatNum(fh.bat.minVolt)} V ; Courant max=${formatNum(fh.bat.maxCurr)} A ; Conso=${formatNum(fh.bat.consumedMah, 0)} mAh</td></tr>`)
        }
        if (fh.ekf) {
            fhRows.push(`<tr><td>EKF (XKF4)</td><td>Max SV=${formatNum(fh.ekf.maxSV)} ; SP=${formatNum(fh.ekf.maxSP)} ; SH=${formatNum(fh.ekf.maxSH)} ; SM=${formatNum(fh.ekf.maxSM)}</td></tr>`)
        }
        if (fh.powr) {
            fhRows.push(`<tr><td>Tension carte (POWR)</td><td>Vcc [${formatNum(fh.powr.minVcc)} ; ${formatNum(fh.powr.maxVcc)}] V ; VServo [${formatNum(fh.powr.minVServo)} ; ${formatNum(fh.powr.maxVServo)}] V</td></tr>`)
        }
        if (fh.events) {
            fhRows.push(`<tr><td>Événements / Failsafes</td><td>Erreurs ERR=${fh.events.errors.length} ; Failsafes=${fh.events.failsafes.length} ; Transitions mode=${fh.events.modes.length}</td></tr>`)
        }
        if (fh.rcou) {
            const motors = fh.rcou.motorChannels.map((m) => `${m.label}(CH${m.channel}): max ${formatNum(m.maxPwm, 0)} (${formatNum(m.maxPct, 0)}%, sat=${m.saturationCount})`).join(' | ')
            fhRows.push(`<tr><td>Sorties moteurs VTOL (RCOU)</td><td>${motors || 'Aucun moteur VTOL détecté'}</td></tr>`)
        }

        // Parameters table
        let paramHtml = ''
        if (!model.parameters.available) {
            paramHtml = `<p style="color:#9a6700;"><strong>Paramètres :</strong> Non vérifiables (absence de message PARM dans le log).</p>`
        } else {
            const entries = Object.entries(model.parameters.selected)
            const rows = entries.slice(0, 80).map(([k, v]) =>
                `<tr><td><code>${escapeHtml(k)}</code></td><td>${escapeHtml(String(v.value))}</td><td>${v.defaultValue != null ? escapeHtml(String(v.defaultValue)) : '—'}</td><td>${v.changedInLog ? 'Modifié en vol' : 'Constant'}</td></tr>`
            ).join('')
            paramHtml = `
                <details>
                    <summary><strong>Paramètres filtrés (${entries.length} sélectionnés${entries.length > 80 ? ', 80 affichés' : ''})</strong></summary>
                    <table style="border-collapse:collapse; margin-top:6px; font-size:12px;">
                        <tr><th style="border:1px solid #ccc;padding:3px 6px;">Nom</th><th style="border:1px solid #ccc;padding:3px 6px;">Valeur</th><th style="border:1px solid #ccc;padding:3px 6px;">Défaut</th><th style="border:1px solid #ccc;padding:3px 6px;">Statut</th></tr>
                        ${rows}
                    </table>
                </details>
            `
        }

        container.innerHTML = `
            <div style="margin:12px 0; padding:12px; border:1px solid #d0d7de; border-radius:6px; background:#ffffff; max-width:1180px; font-family:sans-serif; font-size:13px;">
                <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; margin-bottom:8px;">
                    <strong>Synthèse du modèle de données filtré</strong>
                    ${modBadge}
                </div>
                ${warningsHtml}
                <div style="display:grid; grid-template-columns:repeat(auto-fit, minmax(260px, 1fr)); gap:8px; margin-bottom:10px; font-size:12px;">
                    <div><strong>Log :</strong> ${escapeHtml(model.meta.fileName || 'Inconnu')} (${model.meta.fileSizeBytes} o)<br><strong>SHA-256 :</strong> <code>${escapeHtml((model.meta.logSha256 || '').slice(0, 16))}…</code></div>
                    <div><strong>Messages décodés :</strong> <code>${escapeHtml(model.meta.requestedMessages.join(', '))}</code><br><strong>Temps extraction :</strong> ${model.meta.parseDurationMs} ms</div>
                    <div><strong>Fenêtre (${escapeHtml(model.window.type)}) :</strong> ${escapeHtml(winSegments)}<br><strong>Durée :</strong> ${formatNum(model.window.durationSec, 1)} s</div>
                </div>
                ${fhRows.length > 0 ? `<table style="border-collapse:collapse; width:100%; margin-bottom:10px; font-size:12px;">${fhRows.join('')}</table>` : '<p><em>Aucune section de santé en vol active dans ce filtre (aucun graphique calculé).</em></p>'}
                ${paramHtml}
            </div>
        `
    }

    function escapeHtml(str) {
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
    }

    async function reapplyOnLoadedLog() {
        if (!lastLogBuffer || !lastContext) return
        if (typeof loading_call === 'function') {
            loading_call(async () => { await handleLog(lastLogBuffer, lastContext) })
        } else {
            await handleLog(lastLogBuffer, lastContext)
        }
    }

    /**
     * Main filtered entry point replacing direct unbounded load_log execution when active (F-01..F-07).
     */
    async function handleLog(logFileBuffer, ctx) {
        lastLogBuffer = logFileBuffer
        lastContext = ctx

        const dm = window.ComplianceDataModel
        const extractor = window.ComplianceExtractor
        const filter = getActiveFilter()
        const tempUnmasked = getTempUnmaskedSections()
        const windowOverride = getWindowOverrideFromUI()

        updateFilterModifiedBadge(tempUnmasked)
        ctx.reset()

        try {
            let releasesTags = null
            if (window.LocalCompliance && typeof window.LocalCompliance.loadLocalReleases === 'function') {
                releasesTags = await window.LocalCompliance.loadLocalReleases()
            }

            const logSha256 = await extractor.computeSha256Hex(logFileBuffer)
            const log = new ctx.DataflashParser()
            log.processData(logFileBuffer, [])

            if (typeof ctx.open_in_update === 'function') {
                ctx.open_in_update(log)
            }

            const extracted = extractor.extractDataModel(log, {
                filter,
                tempUnmasked,
                windowOverride,
                fileName: currentFileMeta.name,
                fileSizeBytes: currentFileMeta.size,
                logSha256,
                boardTypes: ctx.board_types,
                paramMetadata: ctx.param_metadata,
                releasesTags
            })

            currentDataModel = extracted.model

            // Populate mode dropdown from log if available
            const modeSelect = document.getElementById('filter-window-mode')
            if (modeSelect && currentDataModel.window.availableModes) {
                const prev = modeSelect.value
                modeSelect.innerHTML = currentDataModel.window.availableModes
                    .map((m) => `<option value="${escapeHtml(m)}">${escapeHtml(m)}</option>`)
                    .join('')
                if (prev && currentDataModel.window.availableModes.includes(prev)) {
                    modeSelect.value = prev
                }
            }

            const reapplyBtn = document.getElementById('reapply-filter-btn')
            const exportBtn = document.getElementById('export-filtered-json-btn')
            if (reapplyBtn) reapplyBtn.disabled = false
            if (exportBtn) exportBtn.disabled = false

            // Populate legacy globals AFTER reset() so HardwareReport renders strictly what the filter allows (F-01)
            const hwSet = new Set([...(filter.hardware || []), ...tempUnmasked])
            const sysSet = new Set([...(filter.system || []), ...tempUnmasked])
            const fhSet = new Set([...(filter.flightHealth || []), ...tempUnmasked])

            if (extracted.model.meta.hasParm) {
                if (hwSet.has('sensors') || hwSet.has('can') || fhSet.has('rcou')) {
                    ctx.setParamsAndDefaults(extracted.rawParams, extracted.rawDefaults)
                } else {
                    const filteredParams = {}
                    const filteredDefaults = {}
                    for (const [k, info] of Object.entries(extracted.model.parameters.selected)) {
                        filteredParams[k] = info.value
                        if (info.defaultValue != null) filteredDefaults[k] = info.defaultValue
                    }
                    ctx.setParamsAndDefaults(filteredParams, filteredDefaults)
                }
            } else {
                ctx.setParamsAndDefaults({}, {})
                ctx.add_warning('exclamation-triangle-orange', document.createTextNode('Log sans message PARM : paramètres marqués « non vérifiables » (F-07).'))
            }

            for (const w of extracted.model.meta.warnings) {
                if (!w.includes('PARM')) {
                    ctx.add_warning('exclamation-triangle-orange', document.createTextNode(w))
                }
            }

            if (hwSet.has('can') && extracted.model.meta.hasParm) {
                ctx.load_can(log)
            }
            if (hwSet.has('firmware')) {
                ctx.renderVersionAndBoard(log)
            }
            if (hwSet.has('watchdog_errors')) {
                ctx.show_watchdog(log)
                ctx.show_internal_errors(log)
                ctx.renderIOMCU(log)
            }
            if (extracted.model.meta.hasParm && (filter.parameters.length > 0 || hwSet.has('sensors'))) {
                ctx.renderFilteredParams(log, hwSet.has('sensors'), extracted.rawParamChanges)
            }
            if (extracted.model.meta.hasParm && (hwSet.has('firmware') || hwSet.has('sensors') || fhSet.has('rcou'))) {
                const ver = ctx.get_version_and_board(log)
                ctx.show_vehicle(ver.build_type)
                ctx.show_outputs(ver.build_type)
            }

            // Only render heavy legacy plots if explicitly enabled in filter or temporarily unmasked (F-01, F-05)
            if (fhSet.has('powr') || sysSet.has('temperature') || sysSet.has('cpu') || sysSet.size > 0) {
                ctx.renderLegacyPlots(log, {
                    temperature: sysSet.has('temperature'),
                    boardVoltage: fhSet.has('powr'),
                    cpu: sysSet.has('cpu'),
                    dataRates: sysSet.has('data_rates'),
                    stack: sysSet.has('stack'),
                    waypoints: sysSet.has('waypoints'),
                    files: sysSet.has('files'),
                    logStats: sysSet.has('log_stats'),
                    clockDrift: sysSet.has('clock_drift')
                })
            }

            renderDataModelSummary(extracted.model)
            return currentDataModel
        } finally {
            const overlay = document.getElementById('loading')
            if (overlay) {
                overlay.style.visibility = 'hidden'
            }
        }
    }

    const api = {
        HIDDEN_SYSTEM_SECTIONS,
        initFilterUI,
        setCurrentFileMeta,
        getActiveFilter,
        getCurrentDataModel: () => currentDataModel,
        handleLog
    }

    if (typeof window !== 'undefined') {
        window.LocalComplianceFilter = api
        window.addEventListener('DOMContentLoaded', initFilterUI)
    }
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api
    }
})(typeof globalThis !== 'undefined' ? globalThis : this)
