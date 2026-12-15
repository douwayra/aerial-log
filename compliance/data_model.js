(function (root) {
    'use strict'

    const US2S = 1e-6

    const MODE_MAPS = {
        // ArduPlane (buildType 3)
        3: {
            0: 'MANUAL', 1: 'CIRCLE', 2: 'STABILIZE', 3: 'TRAINING', 4: 'ACRO',
            5: 'FBWA', 6: 'FBWB', 7: 'CRUISE', 8: 'AUTOTUNE', 10: 'AUTO',
            11: 'RTL', 12: 'LOITER', 13: 'TAKEOFF', 14: 'AVOID_ADSB', 15: 'GUIDED',
            16: 'INITIALISING', 17: 'QSTABILIZE', 18: 'QHOVER', 19: 'QLOITER',
            20: 'QLAND', 21: 'QRTL', 22: 'QAUTOTUNE', 23: 'QACRO', 24: 'THERMAL'
        },
        // ArduCopter / Helicopter (buildType 2, 13)
        2: {
            0: 'STABILIZE', 1: 'ACRO', 2: 'ALT_HOLD', 3: 'AUTO', 4: 'GUIDED',
            5: 'LOITER', 6: 'RTL', 7: 'CIRCLE', 9: 'LAND', 11: 'DRIFT',
            13: 'SPORT', 14: 'FLIP', 15: 'AUTOTUNE', 16: 'POSHOLD', 17: 'BRAKE',
            18: 'THROW', 19: 'AVOID_ADSB', 20: 'GUIDED_NOGPS', 21: 'SMART_RTL',
            22: 'FLOWHOLD', 23: 'FOLLOW', 24: 'ZIGZAG', 25: 'SYSTEMID', 26: 'AUTOROTATE'
        },
        // ArduRover (buildType 1)
        1: {
            0: 'MANUAL', 1: 'ACRO', 3: 'STEERING', 4: 'HOLD', 5: 'LOITER',
            6: 'FOLLOW', 7: 'SIMPLE', 10: 'AUTO', 11: 'RTL', 12: 'SMART_RTL',
            15: 'GUIDED', 16: 'INITIALISING'
        },
        // AntennaTracker (buildType 4)
        4: {
            0: 'MANUAL', 1: 'STOP', 2: 'SCAN', 3: 'SERVO_TEST', 10: 'AUTO', 16: 'INITIALISING'
        },
        // ArduSub (buildType 7)
        7: {
            0: 'STABILIZE', 1: 'ACRO', 2: 'ALT_HOLD', 3: 'AUTO', 4: 'GUIDED',
            7: 'CIRCLE', 9: 'SURFACE', 16: 'POSHOLD', 19: 'MANUAL'
        }
    }
    MODE_MAPS[13] = MODE_MAPS[2]

    function resolveModeName(modeVal, buildType) {
        const map = MODE_MAPS[buildType] || MODE_MAPS[3]
        if (map && (modeVal in map)) {
            return map[modeVal]
        }
        return 'MODE_' + String(modeVal)
    }

    const HARDWARE_SECTION_MESSAGES = {
        firmware: ['VER', 'MSG'],
        sensors: ['IMU', 'MAG', 'BARO', 'GPS', 'ARSP'],
        can: ['CAND', 'CANS'],
        watchdog_errors: ['WDOG', 'MON', 'PM', 'IOMC']
    }

    const FLIGHT_HEALTH_SECTION_MESSAGES = {
        vibe: ['VIBE'],
        gps: ['GPS'],
        bat: ['BAT'],
        ekf: ['XKF4'],
        powr: ['POWR'],
        events: ['ERR', 'EV', 'MODE', 'MSG'],
        rcou: ['RCOU']
    }

    const SYSTEM_SECTION_MESSAGES = {
        temperature: ['HEAT', 'MCU', 'POWR', 'IMU'],
        cpu: ['PM'],
        stack: ['STAK'],
        data_rates: ['FMT'],
        log_stats: ['DSF'],
        waypoints: ['CMD', 'FNCE', 'RALY'],
        files: ['FILE'],
        clock_drift: ['GPS']
    }

    const DEFAULT_FILTER_PRESETS = {
        standard: {
            id: 'standard',
            label: 'Standard conformité (Matériel + Paramètres + Santé en vol)',
            hardware: ['firmware', 'sensors', 'can', 'watchdog_errors'],
            parameters: ['Q_ENABLE', 'Q_FRAME_*', 'Q_M_*', 'SERVO*_FUNCTION', 'BATT_*', 'ARMING_*', 'INS_*', 'COMPASS_*', 'GPS*', 'ARSPD_*', 'CAN_*'],
            flightHealth: ['vibe', 'gps', 'bat', 'ekf', 'powr', 'events', 'rcou'],
            system: [],
            window: { type: 'armed' }
        },
        params_only: {
            id: 'params_only',
            label: 'Paramètres uniquement (sans graphiques)',
            hardware: [],
            parameters: ['Q_ENABLE', 'Q_FRAME_*', 'Q_M_*', 'BATT_*'],
            flightHealth: [],
            system: [],
            window: { type: 'armed' }
        },
        full_diagnostic: {
            id: 'full_diagnostic',
            label: 'Diagnostic complet (avec sections système)',
            hardware: ['firmware', 'sensors', 'can', 'watchdog_errors'],
            parameters: ['*'],
            flightHealth: ['vibe', 'gps', 'bat', 'ekf', 'powr', 'events', 'rcou'],
            system: ['temperature', 'cpu', 'stack', 'data_rates', 'log_stats', 'waypoints', 'files', 'clock_drift'],
            window: { type: 'armed' }
        }
    }

    /**
     * Create an empty normalized DataModel object (JSON-serializable).
     */
    function createEmptyDataModel() {
        return {
            schemaVersion: '1.0',
            meta: {
                fileName: null,
                fileSizeBytes: 0,
                logSha256: null,
                hasParm: false,
                analyzedAt: null,
                parseDurationMs: 0,
                requestedMessages: [],
                filterModified: false,
                hiddenSectionsShown: [],
                warnings: []
            },
            window: {
                type: 'armed',
                modeName: null,
                startSec: null,
                endSec: null,
                segments: [],
                armedIntervals: [],
                availableModes: [],
                fallbackUsed: false,
                durationSec: 0
            },
            hardware: {
                firmwareString: null,
                osString: null,
                flightController: null,
                boardId: null,
                boardName: null,
                buildType: null,
                vehicleKey: null,
                fwHash: null,
                officialRelease: null,
                sensors: null,
                canNodes: null,
                watchdog: null,
                internalErrors: null,
                iomcu: null
            },
            parameters: {
                available: false,
                patterns: [],
                selected: {},
                missingRequested: [],
                totalCount: 0,
                changedCount: 0
            },
            flightHealth: {},
            system: {}
        }
    }

    /**
     * Resolve the minimal list of DataFlash message types required by a filter and temporary unmasked sections.
     * Ensures unused message types are never decoded (F-01, F-02).
     */
    function resolveRequestedMessageTypes(filter, tempUnmaskedSections) {
        const cfg = filter || {}
        const msgSet = new Set(['VER'])

        const hwSections = Array.isArray(cfg.hardware) ? cfg.hardware : []
        const paramPatterns = Array.isArray(cfg.parameters) ? cfg.parameters : []
        const fhSections = Array.isArray(cfg.flightHealth) ? cfg.flightHealth : []
        const sysSections = Array.isArray(cfg.system) ? cfg.system : []
        const extraSections = Array.isArray(tempUnmaskedSections) ? tempUnmaskedSections : []

        if (paramPatterns.length > 0 || hwSections.includes('sensors') || hwSections.includes('can') || fhSections.includes('rcou') || cfg.signatureRequired !== false) {
            msgSet.add('PARM')
        }

        for (const sec of hwSections) {
            const list = HARDWARE_SECTION_MESSAGES[sec]
            if (list) {
                for (const m of list) msgSet.add(m)
            }
        }

        if (fhSections.length > 0) {
            // Window calculation needs EV and MODE (F-04)
            msgSet.add('EV')
            msgSet.add('MODE')
        }

        for (const sec of fhSections) {
            const list = FLIGHT_HEALTH_SECTION_MESSAGES[sec]
            if (list) {
                for (const m of list) msgSet.add(m)
            }
        }

        for (const sec of [...sysSections, ...extraSections]) {
            const list = SYSTEM_SECTION_MESSAGES[sec]
            if (list) {
                for (const m of list) msgSet.add(m)
            }
            const hwList = HARDWARE_SECTION_MESSAGES[sec]
            if (hwList) {
                for (const m of hwList) msgSet.add(m)
            }
            const fhList = FLIGHT_HEALTH_SECTION_MESSAGES[sec]
            if (fhList) {
                for (const m of fhList) msgSet.add(m)
            }
        }

        return Array.from(msgSet).sort()
    }

    /**
     * Match a parameter name against exact names or wildcard patterns (e.g. "Q_M_*", "SERVO*_FUNCTION").
     */
    function matchParamPattern(paramName, pattern) {
        if (!pattern || typeof pattern !== 'string') {
            return false
        }
        const p = pattern.trim()
        if (p === '*') {
            return true
        }
        if (!p.includes('*')) {
            return paramName === p
        }
        const escaped = p.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')
        const regex = new RegExp('^' + escaped + '$')
        return regex.test(paramName)
    }

    /**
     * Filter parameters according to exact names or prefix/wildcard patterns (F-03).
     */
    function selectParametersByPatterns(allParams, defaults, paramChanges, patterns) {
        const list = Array.isArray(patterns) ? patterns : []
        const selected = {}
        const missingRequested = []

        if (!allParams || typeof allParams !== 'object') {
            for (const pat of list) {
                if (pat && !pat.includes('*')) {
                    missingRequested.push(pat)
                }
            }
            return { selected, missingRequested }
        }

        const paramNames = Object.keys(allParams).sort()

        for (const pat of list) {
            if (!pat || typeof pat !== 'string') {
                continue
            }
            const trimmed = pat.trim()
            if (!trimmed) {
                continue
            }
            let matchedAny = false
            for (const name of paramNames) {
                if (matchParamPattern(name, trimmed)) {
                    matchedAny = true
                    if (!(name in selected)) {
                        const changes = (paramChanges && paramChanges[name]) ? paramChanges[name] : []
                        selected[name] = {
                            value: allParams[name],
                            defaultValue: (defaults && name in defaults) ? defaults[name] : null,
                            changedInLog: changes.length > 0,
                            changes
                        }
                    }
                }
            }
            if (!matchedAny && !trimmed.includes('*')) {
                missingRequested.push(trimmed)
            }
        }

        return { selected, missingRequested }
    }

    /**
     * Compute armed intervals [startSec, endSec] from EV messages (ArduPilot EV Id 10 = ARMED, 11 = DISARMED).
     */
    function extractArmedIntervals(evMsg, logEndSec) {
        const intervals = []
        if (!evMsg || !evMsg.Id || !evMsg.TimeUS) {
            return intervals
        }
        let currentArmStart = null
        for (let i = 0; i < evMsg.Id.length; i++) {
            const id = evMsg.Id[i]
            const t = evMsg.TimeUS[i] * US2S
            if (id === 10 && currentArmStart === null) {
                currentArmStart = t
            } else if (id === 11 && currentArmStart !== null) {
                intervals.push([currentArmStart, Math.max(currentArmStart, t)])
                currentArmStart = null
            }
        }
        if (currentArmStart !== null) {
            const end = (typeof logEndSec === 'number' && logEndSec >= currentArmStart) ? logEndSec : currentArmStart
            intervals.push([currentArmStart, end])
        }
        return intervals
    }

    /**
     * Extract flight mode segments from MODE messages.
     */
    function extractModeSegments(modeMsg, logStartSec, logEndSec, buildType) {
        const byMode = {}
        const transitions = []
        if (!modeMsg || !modeMsg.TimeUS || modeMsg.TimeUS.length === 0) {
            return { byMode, availableModes: [], transitions }
        }
        const len = modeMsg.TimeUS.length
        for (let i = 0; i < len; i++) {
            const start = modeMsg.TimeUS[i] * US2S
            const end = (i + 1 < len) ? (modeMsg.TimeUS[i + 1] * US2S) : Math.max(start, logEndSec != null ? logEndSec : start)
            const modeName = (modeMsg.asText && modeMsg.asText[i])
                ? String(modeMsg.asText[i])
                : resolveModeName(modeMsg.Mode ? modeMsg.Mode[i] : '?', buildType)
            transitions.push({ timeSec: start, mode: modeName, reason: modeMsg.Rsn ? modeMsg.Rsn[i] : null })
            if (!byMode[modeName]) {
                byMode[modeName] = []
            }
            byMode[modeName].push([start, Math.max(start, end)])
        }
        return {
            byMode,
            availableModes: Object.keys(byMode),
            transitions
        }
    }

    /**
     * Compute active flight window segments based on windowConfig (F-04).
     * Defaults to first arm -> last disarm.
     */
    function computeFlightWindow(evMsg, modeMsg, logStartSec, logEndSec, windowConfig, buildType) {
        const cfg = windowConfig || { type: 'armed' }
        const type = cfg.type || 'armed'
        const armedIntervals = extractArmedIntervals(evMsg, logEndSec)
        const modeInfo = extractModeSegments(modeMsg, logStartSec, logEndSec, buildType)

        let segments = []
        let fallbackUsed = false
        let modeName = cfg.modeName || null
        let startSec = (typeof cfg.startSec === 'number') ? cfg.startSec : null
        let endSec = (typeof cfg.endSec === 'number') ? cfg.endSec : null

        if (type === 'armed') {
            if (armedIntervals.length > 0) {
                const firstArm = armedIntervals[0][0]
                const lastDisarm = armedIntervals[armedIntervals.length - 1][1]
                segments = [[firstArm, lastDisarm]]
                startSec = firstArm
                endSec = lastDisarm
            } else {
                // No EV arm/disarm markers in log: fallback to full log with explicit flag
                fallbackUsed = true
                if (typeof logStartSec === 'number' && typeof logEndSec === 'number') {
                    segments = [[logStartSec, logEndSec]]
                    startSec = logStartSec
                    endSec = logEndSec
                }
            }
        } else if (type === 'flight_mode') {
            if (modeName && modeInfo.byMode[modeName]) {
                segments = modeInfo.byMode[modeName]
                startSec = segments[0][0]
                endSec = segments[segments.length - 1][1]
            }
        } else if (type === 'range') {
            if (typeof startSec === 'number' && typeof endSec === 'number' && endSec >= startSec) {
                segments = [[startSec, endSec]]
            }
        } else if (type === 'full') {
            if (typeof logStartSec === 'number' && typeof logEndSec === 'number') {
                segments = [[logStartSec, logEndSec]]
                startSec = logStartSec
                endSec = logEndSec
            }
        }

        let durationSec = 0
        for (const [s, e] of segments) {
            durationSec += Math.max(0, e - s)
        }

        return {
            type,
            modeName,
            startSec,
            endSec,
            segments,
            armedIntervals,
            availableModes: modeInfo.availableModes,
            modeTransitions: modeInfo.transitions,
            fallbackUsed,
            durationSec
        }
    }

    /**
     * Check whether timestamp tSec falls inside any [start, end] segment.
     */
    function isTimeInSegments(tSec, segments) {
        if (!Array.isArray(segments) || segments.length === 0) {
            return false
        }
        for (let i = 0; i < segments.length; i++) {
            if (tSec >= segments[i][0] && tSec <= segments[i][1]) {
                return true
            }
        }
        return false
    }

    /**
     * Filter parallel time and column arrays strictly to the given window segments.
     */
    function filterSeriesByWindow(timeUS, columnsByName, segments) {
        const timeSec = []
        const filteredCols = {}
        const colNames = Object.keys(columnsByName || {})
        for (const name of colNames) {
            filteredCols[name] = []
        }

        if (!timeUS || timeUS.length === 0) {
            return { timeSec, columns: filteredCols }
        }

        for (let i = 0; i < timeUS.length; i++) {
            const tSec = timeUS[i] * US2S
            if (!isTimeInSegments(tSec, segments)) {
                continue
            }
            timeSec.push(tSec)
            for (const name of colNames) {
                const src = columnsByName[name]
                filteredCols[name].push(src ? src[i] : null)
            }
        }

        return { timeSec, columns: filteredCols }
    }

    const api = {
        US2S,
        MODE_MAPS,
        resolveModeName,
        HARDWARE_SECTION_MESSAGES,
        FLIGHT_HEALTH_SECTION_MESSAGES,
        SYSTEM_SECTION_MESSAGES,
        DEFAULT_FILTER_PRESETS,
        createEmptyDataModel,
        resolveRequestedMessageTypes,
        matchParamPattern,
        selectParametersByPatterns,
        extractArmedIntervals,
        extractModeSegments,
        computeFlightWindow,
        isTimeInSegments,
        filterSeriesByWindow
    }

    if (typeof window !== 'undefined') {
        window.ComplianceDataModel = api
    }
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api
    }
})(typeof globalThis !== 'undefined' ? globalThis : this)
