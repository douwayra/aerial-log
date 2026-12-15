(function (root) {
    'use strict'

    let dm = null
    let offlineBridge = null
    if (typeof window !== 'undefined') {
        dm = window.ComplianceDataModel
        offlineBridge = window.LocalCompliance || null
    }
    if (!dm && typeof require === 'function') {
        dm = require('./data_model.js')
        try {
            offlineBridge = require('./offline_bridge.js')
        } catch {
            offlineBridge = null
        }
    }

    const VEHICLE_BUILD_TYPES = {
        1: { key: 'Rover', name: 'Rover' },
        2: { key: 'Copter', name: 'Copter' },
        3: { key: 'Plane', name: 'Plane' },
        4: { key: 'AntennaTracker', name: 'Antenna Tracker' },
        7: { key: 'Sub', name: 'Sub' },
        12: { key: 'Blimp', name: 'Blimp' },
        13: { key: 'Copter', name: 'Helicopter' }
    }

    const BUILD_NAME_TO_ID = {
        ArduRover: 1,
        ArduCopter: 2,
        ArduPlane: 3,
        AntennaTracker: 4,
        ArduSub: 7,
        Blimp: 12
    }

    const EV_LABELS = {
        10: 'ARMED',
        11: 'DISARMED',
        15: 'AUTO_ARMED',
        17: 'LAND_COMPLETE_MAYBE',
        18: 'LAND_COMPLETE',
        28: 'NOT_LANDED',
        43: 'INIT_SIMPLE_BEARING',
        56: 'PARACHUTE_RELEASED',
        66: 'EKF_ALT_RESET'
    }

    /**
     * Compute SHA-256 hex digest of an ArrayBuffer or Uint8Array (browser WebCrypto or Node crypto).
     */
    async function computeSha256Hex(input) {
        if (!input) {
            return null
        }
        const bytes = input instanceof Uint8Array ? input : new Uint8Array(input)
        if (typeof globalThis !== 'undefined' && globalThis.crypto && globalThis.crypto.subtle) {
            const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes)
            return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('')
        }
        if (typeof require === 'function') {
            const nodeCrypto = require('node:crypto')
            return nodeCrypto.createHash('sha256').update(bytes).digest('hex')
        }
        return null
    }

    /**
     * Extract all PARM entries, defaults, and mid-flight parameter changes without throwing when PARM is missing (F-07).
     */
    function extractParamsFromLog(log) {
        const params = {}
        const defaults = {}
        const paramChanges = {}
        const paramTime = {}

        if (!log || !log.messageTypes || !('PARM' in log.messageTypes)) {
            return { hasParm: false, params, defaults, paramChanges }
        }

        const PARM = log.get('PARM')
        if (!PARM || !PARM.Name) {
            return { hasParm: false, params, defaults, paramChanges }
        }

        for (let i = 0; i < PARM.Name.length; i++) {
            const name = PARM.Name[i]
            const time = PARM.TimeUS[i] * dm.US2S
            const value = PARM.Value[i]

            if ((name in params) && (params[name] !== value)) {
                if (!(name in paramChanges)) {
                    paramChanges[name] = [{ time, value: params[name] }]
                }
                paramChanges[name].push({ time, value })
            }

            params[name] = value
            paramTime[name] = time

            if ('Default' in PARM) {
                const defaultVal = PARM.Default[i]
                if (!Number.isNaN(defaultVal)) {
                    defaults[name] = defaultVal
                }
            }
        }

        return { hasParm: true, params, defaults, paramChanges }
    }

    /**
     * Estimate log [startSec, endSec] from available timestamped messages in log.
     */
    function estimateLogTimeBounds(log, requestedMessages) {
        let minSec = null
        let maxSec = null

        const candidates = new Set([...(requestedMessages || []), 'EV', 'MODE', 'VIBE', 'GPS', 'BAT', 'POWR', 'PARM', 'VER', 'MSG'])
        for (const msgName of candidates) {
            if (!log.messageTypes || !(msgName in log.messageTypes)) {
                continue
            }
            const mt = log.messageTypes[msgName]
            let times = null
            if (mt.instances && Object.keys(mt.instances).length > 0) {
                const firstInst = Object.keys(mt.instances)[0]
                times = log.get_instance(msgName, firstInst, 'TimeUS')
            } else if (mt.expressions && mt.expressions.includes('TimeUS')) {
                times = log.get(msgName, 'TimeUS')
            }
            if (times && times.length > 0) {
                const s = times[0] * dm.US2S
                const e = times[times.length - 1] * dm.US2S
                if (minSec === null || s < minSec) minSec = s
                if (maxSec === null || e > maxSec) maxSec = e
            }
        }
        return {
            startSec: minSec !== null ? minSec : 0,
            endSec: maxSec !== null ? maxSec : 0
        }
    }

    function extractVersionAndBoard(log, boardTypes, releasesTags) {
        let firmwareString = null
        let fwHash = null
        let boardId = null
        let buildType = null
        let osString = null
        let flightController = null

        if (log.messageTypes && ('VER' in log.messageTypes)) {
            const VER = log.get('VER')
            if (VER && VER.FWS && VER.FWS.length > 0) {
                firmwareString = VER.FWS[0]
                if ('GH' in VER && VER.GH.length > 0) {
                    fwHash = VER.GH[0].toString(16).padStart(8, '0')
                }
                if ('APJ' in VER && VER.APJ.length > 0 && VER.APJ[0] !== 0) {
                    boardId = VER.APJ[0]
                }
                if ('BU' in VER && VER.BU.length > 0) {
                    buildType = VER.BU[0]
                }
            }
        }

        if (log.messageTypes && ('MSG' in log.messageTypes)) {
            const MSG = log.get('MSG')
            if (MSG && MSG.Message) {
                const len = MSG.Message.length
                const buildRegex = new RegExp('(' + Object.keys(BUILD_NAME_TO_ID).join('|') + ').+\\((.+)\\)')
                for (let i = 0; i < len - 3; i++) {
                    const msg = MSG.Message[i]
                    if (firmwareString != null && firmwareString !== msg) {
                        continue
                    }
                    if (!String(MSG.Message[i + 3]).startsWith('Param space used:')) {
                        continue
                    }
                    const found = buildRegex.exec(msg)
                    if (!found) {
                        continue
                    }
                    if (firmwareString == null) firmwareString = found[0]
                    if (buildType == null) buildType = BUILD_NAME_TO_ID[found[1]]
                    if (fwHash == null) fwHash = found[2]
                    osString = MSG.Message[i + 1]
                    flightController = MSG.Message[i + 2]
                    break
                }
            }
        }

        const vehicleInfo = buildType != null ? VEHICLE_BUILD_TYPES[buildType] : null
        const boardName = (boardId != null && boardTypes && (String(boardId) in boardTypes)) ? boardTypes[String(boardId)] : null

        let officialRelease = null
        if (fwHash && Array.isArray(releasesTags) && offlineBridge && typeof offlineBridge.matchReleaseHash === 'function') {
            officialRelease = offlineBridge.matchReleaseHash(releasesTags, fwHash)
        }

        return {
            firmwareString,
            osString,
            flightController,
            boardId,
            boardName,
            buildType,
            vehicleKey: vehicleInfo ? vehicleInfo.key : null,
            fwHash,
            officialRelease
        }
    }

    function extractSensors(log, params) {
        const sensors = { imu: [], compass: [], baro: [], gps: [], airspeed: [] }

        // IMU
        for (let i = 0; i < 5; i++) {
            const prefix = i < 3 ? 'INS_' : ('INS' + (i + 1) + '_')
            const num = i < 3 ? (i === 0 ? '' : String(i + 1)) : ''
            const suffix = i < 3 ? ['GYR_ID', 'ACC_ID', 'USE'] : ['GYR_ID', 'ACC_ID', 'USE']
            const gyrKey = i < 3 ? ('INS_GYR' + (i === 0 ? '' : (i + 1)) + '_ID') : ('INS' + (i + 1) + '_GYR_ID')
            const accKey = i < 3 ? ('INS_ACC' + (i === 0 ? '' : (i + 1)) + '_ID') : ('INS' + (i + 1) + '_ACC_ID')
            const useKey = i < 3 ? ('INS_USE' + (i === 0 ? '' : (i + 1))) : ('INS' + (i + 1) + '_USE')
            void prefix; void num; void suffix

            const gyroId = params[gyrKey]
            const accId = params[accKey]
            if ((gyroId != null && gyroId !== 0) || (accId != null && accId !== 0)) {
                const entry = {
                    index: i,
                    gyroId: gyroId || 0,
                    accelId: accId || 0,
                    use: params[useKey] != null ? params[useKey] : null,
                    accHealthy: null,
                    gyroHealthy: null
                }
                if (log.messageTypes && log.messageTypes.IMU && log.messageTypes.IMU.instances && String(i) in log.messageTypes.IMU.instances) {
                    const ah = log.get_instance('IMU', String(i), 'AH')
                    const gh = log.get_instance('IMU', String(i), 'GH')
                    if (ah) entry.accHealthy = ah.every((v) => v === 1)
                    if (gh) entry.gyroHealthy = gh.every((v) => v === 1)
                }
                sensors.imu.push(entry)
            }
        }

        // Compass
        for (let i = 1; i <= 8; i++) {
            const idKey = i === 1 ? 'COMPASS_DEV_ID' : ('COMPASS_DEV_ID' + i)
            const devId = params[idKey]
            if (devId != null && devId !== 0) {
                sensors.compass.push({
                    index: i - 1,
                    devId,
                    use: params['COMPASS_USE' + (i === 1 ? '' : i)] != null ? params['COMPASS_USE' + (i === 1 ? '' : i)] : null,
                    external: params['COMPASS_EXTERN' + (i === 1 ? '' : i)] != null ? params['COMPASS_EXTERN' + (i === 1 ? '' : i)] : null
                })
            }
        }

        // Barometer
        for (let i = 1; i <= 3; i++) {
            const idKey = 'BARO' + i + '_DEVID'
            const devId = params[idKey]
            if (devId != null && devId !== 0) {
                sensors.baro.push({ index: i - 1, devId })
            }
        }

        // GPS
        for (let i = 0; i < 2; i++) {
            const idx = i === 0 ? '' : String(i + 1)
            const legacyKey = 'GPS_TYPE' + idx
            const newKey = 'GPS' + (i + 1) + '_TYPE'
            const gpsType = (legacyKey in params) ? params[legacyKey] : params[newKey]
            if (gpsType != null && gpsType !== 0) {
                sensors.gps.push({
                    index: i,
                    type: gpsType,
                    canNodeId: params['GPS_CAN_NODEID' + (i + 1)] ?? params['GPS' + (i + 1) + '_CAN_NODEID'] ?? null
                })
            }
        }

        // Airspeed
        for (let i = 0; i < 2; i++) {
            const prefix = i === 0 ? 'ARSPD_' : ('ARSPD' + (i + 1) + '_')
            const typeVal = params[prefix + 'TYPE']
            const devId = params[prefix + 'DEVID']
            if ((typeVal != null && typeVal !== 0) || (devId != null && devId !== 0)) {
                sensors.airspeed.push({
                    index: i,
                    type: typeVal ?? null,
                    devId: devId ?? null,
                    use: params[prefix + 'USE'] ?? null
                })
            }
        }

        return sensors
    }

    function extractCanNodes(log) {
        const nodes = []
        if (!log.messageTypes || !('CAND' in log.messageTypes) || !log.messageTypes.CAND.instances) {
            return nodes
        }

        const cansHealthByNode = {}
        if ('CANS' in log.messageTypes && log.messageTypes.CANS.instances) {
            for (const inst of Object.keys(log.messageTypes.CANS.instances)) {
                const cans = log.get_instance('CANS', inst)
                if (cans && cans.TimeUS && cans.TimeUS.length > 0) {
                    const last = cans.TimeUS.length - 1
                    cansHealthByNode[inst] = {
                        minHealth: cans.H ? Math.min(...cans.H) : null,
                        txErrors: cans.TxErr ? cans.TxErr[last] : null,
                        rxErrors: cans.RxErr ? cans.RxErr[last] : null
                    }
                }
            }
        }

        const haveDriver = log.messageTypes.CAND.expressions.includes('Driver')
        for (const inst of Object.keys(log.messageTypes.CAND.instances)) {
            const CAND = log.get_instance('CAND', inst)
            const nodeId = parseInt(inst, 10)
            const seen = new Set()
            for (let i = 0; i < CAND.Name.length; i++) {
                const driver = haveDriver ? CAND.Driver[i] : 0
                const version = CAND.Major[i] + '.' + CAND.Minor[i]
                const hash = CAND.Version[i].toString(16).padStart(8, '0')
                const key = `${driver}:${nodeId}:${CAND.Name[i]}:${version}:${hash}`
                if (seen.has(key)) {
                    continue
                }
                seen.add(key)
                nodes.push({
                    driver,
                    nodeId,
                    name: CAND.Name[i],
                    version,
                    hash,
                    uid1: '0x' + CAND.UID1[i].toString(16),
                    uid2: '0x' + CAND.UID2[i].toString(16),
                    health: cansHealthByNode[inst] || null
                })
            }
        }
        return nodes
    }

    function extractWatchdogAndErrors(log) {
        const watchdog = []
        if (log.messageTypes && 'WDOG' in log.messageTypes) {
            const WDOG = log.get('WDOG')
            for (let i = 0; i < WDOG.TimeUS.length; i++) {
                watchdog.push({
                    timeSec: WDOG.TimeUS[i] * dm.US2S,
                    task: WDOG.Tsk ? WDOG.Tsk[i] : null,
                    internalErrors: WDOG.IE ? WDOG.IE[i] : null,
                    threadName: WDOG.TN ? WDOG.TN[i] : null
                })
            }
        }

        const internalErrors = []
        if (log.messageTypes && 'PM' in log.messageTypes) {
            const expr = log.messageTypes.PM.expressions
            const errField = expr.includes('IntE') ? 'IntE' : (expr.includes('InE') ? 'InE' : null)
            const cntField = expr.includes('ErrC') ? 'ErrC' : (expr.includes('ErC') ? 'ErC' : null)
            if (errField && cntField && expr.includes('ErrL')) {
                const PM = log.get('PM')
                for (let i = 0; i < PM.TimeUS.length; i++) {
                    if (PM[errField][i] !== 0 || PM[cntField][i] !== 0) {
                        internalErrors.push({
                            source: 'PM',
                            timeSec: PM.TimeUS[i] * dm.US2S,
                            mask: PM[errField][i],
                            line: PM.ErrL[i],
                            count: PM[cntField][i]
                        })
                    }
                }
            }
        }
        if (log.messageTypes && 'MON' in log.messageTypes) {
            const MON = log.get('MON')
            for (let i = 0; i < MON.TimeUS.length; i++) {
                if (MON.IErr[i] !== 0 || MON.IErrCnt[i] !== 0) {
                    internalErrors.push({
                        source: 'MON',
                        timeSec: MON.TimeUS[i] * dm.US2S,
                        mask: MON.IErr[i],
                        line: MON.IErrLn[i],
                        count: MON.IErrCnt[i]
                    })
                }
            }
        }

        let iomcu = null
        if (log.messageTypes && 'IOMC' in log.messageTypes) {
            const IOMC = log.get('IOMC')
            iomcu = {
                readStatusErrors: ('RSErr' in IOMC) ? Math.max(...IOMC.RSErr) : 0,
                fcErrors: ('Nerr' in IOMC) ? Math.max(...IOMC.Nerr) : 0,
                iomcuErrors: ('Nerr2' in IOMC) ? Math.max(...IOMC.Nerr2) : 0,
                delayedPackets: ('NDel' in IOMC) ? Math.max(...IOMC.NDel) : 0
            }
        }

        return { watchdog, internalErrors, iomcu }
    }

    function arrayMax(arr) {
        if (!arr || arr.length === 0) return null
        let m = -Infinity
        for (let i = 0; i < arr.length; i++) {
            const v = arr[i]
            if (typeof v === 'number' && !Number.isNaN(v) && v > m) m = v
        }
        return m === -Infinity ? null : m
    }

    function arrayMin(arr) {
        if (!arr || arr.length === 0) return null
        let m = Infinity
        for (let i = 0; i < arr.length; i++) {
            const v = arr[i]
            if (typeof v === 'number' && !Number.isNaN(v) && v < m) m = v
        }
        return m === Infinity ? null : m
    }

    function getMessageInstances(log, msgName) {
        if (!log.messageTypes || !(msgName in log.messageTypes)) {
            return []
        }
        const mt = log.messageTypes[msgName]
        if (mt.instances && Object.keys(mt.instances).length > 0) {
            return Object.keys(mt.instances).map((inst) => ({
                instance: inst,
                msg: log.get_instance(msgName, inst)
            }))
        }
        return [{ instance: '0', msg: log.get(msgName) }]
    }

    function extractVibeHealth(log, segments) {
        const items = getMessageInstances(log, 'VIBE')
        if (items.length === 0) return null

        const instances = {}
        let maxVibeX = null
        let maxVibeY = null
        let maxVibeZ = null
        let maxClipIncrease = null

        for (const { instance, msg } of items) {
            if (!msg || !msg.TimeUS) continue
            const cols = {
                VibeX: msg.VibeX,
                VibeY: msg.VibeY,
                VibeZ: msg.VibeZ,
                Clip: msg.Clip ?? msg.Clip0
            }
            const filtered = dm.filterSeriesByWindow(msg.TimeUS, cols, segments)
            if (filtered.timeSec.length === 0) continue

            const vx = arrayMax(filtered.columns.VibeX)
            const vy = arrayMax(filtered.columns.VibeY)
            const vz = arrayMax(filtered.columns.VibeZ)
            const clipArr = filtered.columns.Clip
            const clipInc = (clipArr && clipArr.length >= 2 && clipArr[0] != null && clipArr[clipArr.length - 1] != null)
                ? Math.max(0, clipArr[clipArr.length - 1] - clipArr[0])
                : 0

            instances[instance] = {
                timeSec: filtered.timeSec,
                vibeX: filtered.columns.VibeX,
                vibeY: filtered.columns.VibeY,
                vibeZ: filtered.columns.VibeZ,
                clip: clipArr,
                maxVibeX: vx,
                maxVibeY: vy,
                maxVibeZ: vz,
                clipIncrease: clipInc
            }

            if (vx != null && (maxVibeX == null || vx > maxVibeX)) maxVibeX = vx
            if (vy != null && (maxVibeY == null || vy > maxVibeY)) maxVibeY = vy
            if (vz != null && (maxVibeZ == null || vz > maxVibeZ)) maxVibeZ = vz
            if (maxClipIncrease == null || clipInc > maxClipIncrease) maxClipIncrease = clipInc
        }

        if (Object.keys(instances).length === 0) return null
        return { instances, maxVibeX, maxVibeY, maxVibeZ, maxClipIncrease }
    }

    function extractGpsHealth(log, segments) {
        const items = getMessageInstances(log, 'GPS')
        if (items.length === 0) return null

        const instances = {}
        let minStatus = null
        let minNSats = null
        let maxHDop = null

        for (const { instance, msg } of items) {
            if (!msg || !msg.TimeUS || instance === '2') continue
            const filtered = dm.filterSeriesByWindow(msg.TimeUS, {
                Status: msg.Status,
                NSats: msg.NSats,
                HDop: msg.HDop
            }, segments)
            if (filtered.timeSec.length === 0) continue

            const instMinStatus = arrayMin(filtered.columns.Status)
            const instMinSats = arrayMin(filtered.columns.NSats)
            const instMaxHdop = arrayMax(filtered.columns.HDop)

            instances[instance] = {
                timeSec: filtered.timeSec,
                status: filtered.columns.Status,
                nSats: filtered.columns.NSats,
                hDop: filtered.columns.HDop,
                minStatus: instMinStatus,
                minNSats: instMinSats,
                maxHDop: instMaxHdop
            }

            if (instMinStatus != null && (minStatus == null || instMinStatus < minStatus)) minStatus = instMinStatus
            if (instMinSats != null && (minNSats == null || instMinSats < minNSats)) minNSats = instMinSats
            if (instMaxHdop != null && (maxHDop == null || instMaxHdop > maxHDop)) maxHDop = instMaxHdop
        }

        if (Object.keys(instances).length === 0) return null
        return { instances, minStatus, minNSats, maxHDop }
    }

    function extractBatHealth(log, segments) {
        const items = getMessageInstances(log, 'BAT')
        if (items.length === 0) return null

        const instances = {}
        let minVolt = null
        let maxCurr = null
        let consumedMah = null

        for (const { instance, msg } of items) {
            if (!msg || !msg.TimeUS) continue
            const filtered = dm.filterSeriesByWindow(msg.TimeUS, {
                Volt: msg.Volt,
                Curr: msg.Curr,
                CurrTot: msg.CurrTot
            }, segments)
            if (filtered.timeSec.length === 0) continue

            const vMin = arrayMin(filtered.columns.Volt)
            const cMax = arrayMax(filtered.columns.Curr)
            const ct = filtered.columns.CurrTot
            const mah = (ct && ct.length >= 2 && ct[0] != null && ct[ct.length - 1] != null)
                ? Math.max(0, ct[ct.length - 1] - ct[0])
                : null

            instances[instance] = {
                timeSec: filtered.timeSec,
                volt: filtered.columns.Volt,
                curr: filtered.columns.Curr,
                currTot: ct,
                minVolt: vMin,
                maxCurr: cMax,
                consumedMah: mah
            }

            if (vMin != null && (minVolt == null || vMin < minVolt)) minVolt = vMin
            if (cMax != null && (maxCurr == null || cMax > maxCurr)) maxCurr = cMax
            if (mah != null && (consumedMah == null || mah > consumedMah)) consumedMah = mah
        }

        if (Object.keys(instances).length === 0) return null
        return { instances, minVolt, maxCurr, consumedMah }
    }

    function extractEkfHealth(log, segments) {
        const items = getMessageInstances(log, 'XKF4')
        if (items.length === 0) return null

        const instances = {}
        let maxSV = null
        let maxSP = null
        let maxSH = null
        let maxSM = null

        for (const { instance, msg } of items) {
            if (!msg || !msg.TimeUS) continue
            const filtered = dm.filterSeriesByWindow(msg.TimeUS, {
                SV: msg.SV,
                SP: msg.SP,
                SH: msg.SH,
                SM: msg.SM
            }, segments)
            if (filtered.timeSec.length === 0) continue

            const sv = arrayMax(filtered.columns.SV)
            const sp = arrayMax(filtered.columns.SP)
            const sh = arrayMax(filtered.columns.SH)
            const sm = arrayMax(filtered.columns.SM)

            instances[instance] = {
                timeSec: filtered.timeSec,
                sv: filtered.columns.SV,
                sp: filtered.columns.SP,
                sh: filtered.columns.SH,
                sm: filtered.columns.SM,
                maxSV: sv,
                maxSP: sp,
                maxSH: sh,
                maxSM: sm
            }

            if (sv != null && (maxSV == null || sv > maxSV)) maxSV = sv
            if (sp != null && (maxSP == null || sp > maxSP)) maxSP = sp
            if (sh != null && (maxSH == null || sh > maxSH)) maxSH = sh
            if (sm != null && (maxSM == null || sm > maxSM)) maxSM = sm
        }

        if (Object.keys(instances).length === 0) return null
        return { instances, maxSV, maxSP, maxSH, maxSM }
    }

    function extractPowrHealth(log, segments) {
        if (!log.messageTypes || !('POWR' in log.messageTypes)) return null
        const POWR = log.get('POWR')
        if (!POWR || !POWR.TimeUS) return null

        const filtered = dm.filterSeriesByWindow(POWR.TimeUS, {
            Vcc: POWR.Vcc,
            VServo: POWR.VServo,
            Flags: POWR.Flags ?? POWR.Flg
        }, segments)
        if (filtered.timeSec.length === 0) return null

        return {
            timeSec: filtered.timeSec,
            vcc: filtered.columns.Vcc,
            vServo: filtered.columns.VServo,
            flags: filtered.columns.Flags,
            minVcc: arrayMin(filtered.columns.Vcc),
            maxVcc: arrayMax(filtered.columns.Vcc),
            minVServo: arrayMin(filtered.columns.VServo),
            maxVServo: arrayMax(filtered.columns.VServo)
        }
    }

    function extractEventsHealth(log, segments, buildType) {
        const errors = []
        if (log.messageTypes && 'ERR' in log.messageTypes) {
            const ERR = log.get('ERR')
            if (ERR && ERR.TimeUS) {
                for (let i = 0; i < ERR.TimeUS.length; i++) {
                    const tSec = ERR.TimeUS[i] * dm.US2S
                    if (dm.isTimeInSegments(tSec, segments)) {
                        errors.push({
                            timeSec: tSec,
                            subsys: ERR.Subsys ? ERR.Subsys[i] : null,
                            ecode: ERR.ECode ? ERR.ECode[i] : null
                        })
                    }
                }
            }
        }

        const evEvents = []
        if (log.messageTypes && 'EV' in log.messageTypes) {
            const EV = log.get('EV')
            if (EV && EV.TimeUS) {
                for (let i = 0; i < EV.TimeUS.length; i++) {
                    const tSec = EV.TimeUS[i] * dm.US2S
                    if (dm.isTimeInSegments(tSec, segments)) {
                        const id = EV.Id[i]
                        evEvents.push({
                            timeSec: tSec,
                            id,
                            label: EV_LABELS[id] || ('EV_' + id)
                        })
                    }
                }
            }
        }

        const modes = []
        if (log.messageTypes && 'MODE' in log.messageTypes) {
            const MODE = log.get('MODE')
            if (MODE && MODE.TimeUS) {
                for (let i = 0; i < MODE.TimeUS.length; i++) {
                    const tSec = MODE.TimeUS[i] * dm.US2S
                    if (dm.isTimeInSegments(tSec, segments)) {
                        modes.push({
                            timeSec: tSec,
                            mode: (MODE.asText && MODE.asText[i])
                                ? MODE.asText[i]
                                : dm.resolveModeName(MODE.Mode ? MODE.Mode[i] : '?', buildType),
                            reason: MODE.Rsn ? MODE.Rsn[i] : null
                        })
                    }
                }
            }
        }

        const failsafes = []
        const messages = []
        if (log.messageTypes && 'MSG' in log.messageTypes) {
            const MSG = log.get('MSG')
            if (MSG && MSG.TimeUS) {
                for (let i = 0; i < MSG.TimeUS.length; i++) {
                    const tSec = MSG.TimeUS[i] * dm.US2S
                    if (dm.isTimeInSegments(tSec, segments)) {
                        const text = String(MSG.Message[i])
                        messages.push({ timeSec: tSec, text })
                        if (/failsafe/i.test(text)) {
                            failsafes.push({ timeSec: tSec, text })
                        }
                    }
                }
            }
        }

        return { errors, evEvents, modes, messages, failsafes }
    }

    function extractRcouHealth(log, params, segments) {
        if (!log.messageTypes || !('RCOU' in log.messageTypes)) return null
        const RCOU = log.get('RCOU')
        if (!RCOU || !RCOU.TimeUS) return null

        // Identify VTOL motor outputs (SERVOx_FUNCTION 33..40 = Motor1..Motor8)
        const motorSpecs = []
        const numOutputs = (params && params.SERVO_32_ENABLE > 0) ? 32 : 16
        for (let ch = 1; ch <= numOutputs; ch++) {
            const fn = params ? params['SERVO' + ch + '_FUNCTION'] : null
            if (fn != null && fn >= 33 && fn <= 40) {
                const colName = 'C' + ch
                if (colName in RCOU) {
                    const pwmMax = params['SERVO' + ch + '_MAX'] ?? params.Q_M_PWM_MAX ?? params.MOT_PWM_MAX ?? 2000
                    const pwmMin = params['SERVO' + ch + '_MIN'] ?? params.Q_M_PWM_MIN ?? params.MOT_PWM_MIN ?? 1000
                    motorSpecs.push({
                        channel: ch,
                        colName,
                        servoFunc: fn,
                        label: 'Motor' + (fn - 32),
                        pwmMin,
                        pwmMax
                    })
                }
            }
        }

        if (motorSpecs.length === 0) {
            return { motorChannels: [], maxSaturationPct: 0, totalSaturationCount: 0 }
        }

        const cols = {}
        for (const m of motorSpecs) {
            cols[m.colName] = RCOU[m.colName]
        }
        const filtered = dm.filterSeriesByWindow(RCOU.TimeUS, cols, segments)
        if (filtered.timeSec.length === 0) return null

        const motorChannels = []
        let maxSaturationPct = 0
        let totalSaturationCount = 0

        for (const m of motorSpecs) {
            const vals = filtered.columns[m.colName]
            const satThreshold = m.pwmMax - 5
            let satCount = 0
            let maxVal = null
            for (let i = 0; i < vals.length; i++) {
                const v = vals[i]
                if (v == null || Number.isNaN(v)) continue
                if (maxVal === null || v > maxVal) maxVal = v
                if (v >= satThreshold) satCount++
            }
            const span = Math.max(1, m.pwmMax - m.pwmMin)
            const maxPct = maxVal !== null ? Math.max(0, Math.min(100, ((maxVal - m.pwmMin) / span) * 100)) : 0
            if (maxPct > maxSaturationPct) maxSaturationPct = maxPct
            totalSaturationCount += satCount

            motorChannels.push({
                channel: m.channel,
                servoFunc: m.servoFunc,
                label: m.label,
                pwmMin: m.pwmMin,
                pwmMax: m.pwmMax,
                maxPwm: maxVal,
                maxPct,
                saturationCount: satCount,
                timeSec: filtered.timeSec,
                values: vals
            })
        }

        return {
            motorChannels,
            maxSaturationPct,
            totalSaturationCount
        }
    }

    /**
     * Extract a complete normalized DataModel from a parsed DataflashParser log using the profile filter.
     */
    function extractDataModel(log, options) {
        const startTime = (typeof performance !== 'undefined') ? performance.now() : Date.now()
        const opts = options || {}
        const filter = opts.filter || dm.DEFAULT_FILTER_PRESETS.standard
        const tempUnmasked = Array.isArray(opts.tempUnmasked) ? opts.tempUnmasked : []

        const model = dm.createEmptyDataModel()
        model.meta.fileName = opts.fileName || null
        model.meta.fileSizeBytes = opts.fileSizeBytes || 0
        model.meta.logSha256 = opts.logSha256 || null
        model.meta.analyzedAt = new Date().toISOString()
        model.meta.hiddenSectionsShown = [...tempUnmasked]
        model.meta.filterModified = tempUnmasked.length > 0

        const requestedMessages = dm.resolveRequestedMessageTypes(filter, tempUnmasked)
        model.meta.requestedMessages = requestedMessages

        // 1. Parameters (F-03, F-07)
        const paramResult = extractParamsFromLog(log)
        model.meta.hasParm = paramResult.hasParm
        model.parameters.available = paramResult.hasParm
        model.parameters.patterns = Array.isArray(filter.parameters) ? [...filter.parameters] : []

        if (!paramResult.hasParm) {
            model.meta.warnings.push('Log sans message PARM : les paramètres sont marqués « non vérifiables », analyse santé en vol effectuée.')
        } else {
            const { selected, missingRequested } = dm.selectParametersByPatterns(
                paramResult.params,
                paramResult.defaults,
                paramResult.paramChanges,
                filter.parameters
            )
            model.parameters.selected = selected
            model.parameters.missingRequested = missingRequested
            model.parameters.totalCount = Object.keys(selected).length
            model.parameters.changedCount = Object.values(selected).filter((p) => p.changedInLog).length
        }

        // 2. Hardware & Firmware (always extract basic VER info for signature/meta)
        const hwSections = new Set([...(filter.hardware || []), ...tempUnmasked])
        model.hardware = {
            ...model.hardware,
            ...extractVersionAndBoard(log, opts.boardTypes || {}, opts.releasesTags || null)
        }
        if (hwSections.has('sensors') && paramResult.hasParm) {
            model.hardware.sensors = extractSensors(log, paramResult.params)
        }
        if (hwSections.has('can')) {
            model.hardware.canNodes = extractCanNodes(log)
        }
        if (hwSections.has('watchdog_errors')) {
            const we = extractWatchdogAndErrors(log)
            model.hardware.watchdog = we.watchdog
            model.hardware.internalErrors = we.internalErrors
            model.hardware.iomcu = we.iomcu
        }

        // 3. Flight Window & Flight Health (F-01, F-04)
        const fhSections = new Set([...(filter.flightHealth || []), ...tempUnmasked])
        const activeHealthKeys = ['vibe', 'gps', 'bat', 'ekf', 'powr', 'events', 'rcou'].filter((k) => fhSections.has(k))

        if (activeHealthKeys.length > 0) {
            const bounds = estimateLogTimeBounds(log, requestedMessages)
            const evMsg = (log.messageTypes && 'EV' in log.messageTypes) ? log.get('EV') : null
            const modeMsg = (log.messageTypes && 'MODE' in log.messageTypes) ? log.get('MODE') : null
            const winCfg = opts.windowOverride || filter.window || { type: 'armed' }
            model.window = dm.computeFlightWindow(evMsg, modeMsg, bounds.startSec, bounds.endSec, winCfg, model.hardware.buildType)

            if (model.window.fallbackUsed) {
                model.meta.warnings.push('Aucun événement armement/désarmement (EV) détecté : fenêtre rabattue sur le log complet.')
            }

            if (fhSections.has('vibe')) model.flightHealth.vibe = extractVibeHealth(log, model.window.segments)
            if (fhSections.has('gps')) model.flightHealth.gps = extractGpsHealth(log, model.window.segments)
            if (fhSections.has('bat')) model.flightHealth.bat = extractBatHealth(log, model.window.segments)
            if (fhSections.has('ekf')) model.flightHealth.ekf = extractEkfHealth(log, model.window.segments)
            if (fhSections.has('powr')) model.flightHealth.powr = extractPowrHealth(log, model.window.segments)
            if (fhSections.has('events')) model.flightHealth.events = extractEventsHealth(log, model.window.segments, model.hardware.buildType)
            if (fhSections.has('rcou')) model.flightHealth.rcou = extractRcouHealth(log, paramResult.params, model.window.segments)
        }

        const endTime = (typeof performance !== 'undefined') ? performance.now() : Date.now()
        model.meta.parseDurationMs = Math.round((endTime - startTime) * 100) / 100

        return {
            model,
            rawParams: paramResult.params,
            rawDefaults: paramResult.defaults,
            rawParamChanges: paramResult.paramChanges
        }
    }

    const api = {
        VEHICLE_BUILD_TYPES,
        EV_LABELS,
        computeSha256Hex,
        extractParamsFromLog,
        extractDataModel
    }

    if (typeof window !== 'undefined') {
        window.ComplianceExtractor = api
    }
    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api
    }
})(typeof globalThis !== 'undefined' ? globalThis : this)
