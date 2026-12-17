const CONTROL_SURFACE_FUNCTIONS = new Set([4, 19, 21, 77, 78, 79, 80]);
function servoChannels(params) {
    const entries = [];
    for (let index = 1; index <= 32; index += 1) {
        const key = `SERVO${index}_FUNCTION`;
        const value = params[key];
        if (typeof value === "number" && Number.isFinite(value)) {
            entries.push({ channel: `C${index}`, fn: Math.round(value), index });
        }
    }
    return entries.sort((left, right) => left.index - right.index);
}
function setBits(mask) {
    const bits = [];
    const intMask = Math.trunc(mask);
    for (let bit = 0; bit < 32; bit += 1) {
        if ((intMask & (1 << bit)) !== 0)
            bits.push(bit);
    }
    return bits;
}
export function deriveRolesFromParameters(params) {
    const roles = {};
    const notes = [];
    const servos = servoChannels(params);
    // Batteries (§8.4: BATT_MONITOR, BATT2_MONITOR)
    if ((params.BATT_MONITOR ?? 0) > 0) {
        roles.bat_cruise = { kind: "instance", message: "BAT", instance: 0 };
        notes.push("bat_cruise → BAT[0] (BATT_MONITOR > 0)");
    }
    if ((params.BATT2_MONITOR ?? 0) > 0) {
        roles.bat_vtol = { kind: "instance", message: "BAT", instance: 1 };
        notes.push("bat_vtol → BAT[1] (BATT2_MONITOR > 0)");
    }
    // Airspeed sensors (§8.4: ARSPD_TYPE, ARSPD2_TYPE)
    if ((params.ARSPD_TYPE ?? 0) > 0 && (params.ARSPD2_TYPE ?? 0) > 0) {
        const primary = params.ARSPD_PRIMARY === 1 ? 1 : 0;
        const secondary = primary === 1 ? 0 : 1;
        roles.arsp_pri = { kind: "instance", message: "ARSP", instance: primary };
        roles.arsp_sec = { kind: "instance", message: "ARSP", instance: secondary };
        notes.push(`arsp_pri → ARSP[${primary}], arsp_sec → ARSP[${secondary}]`);
    }
    else if ((params.ARSPD_TYPE ?? 0) > 0) {
        roles.arsp_pri = { kind: "instance", message: "ARSP", instance: 0 };
        notes.push("arsp_pri → ARSP[0] (ARSPD_TYPE > 0)");
    }
    else if ((params.ARSPD2_TYPE ?? 0) > 0) {
        roles.arsp_pri = { kind: "instance", message: "ARSP", instance: 1 };
        notes.push("arsp_pri → ARSP[1] (ARSPD2_TYPE > 0)");
    }
    // GPS instances if GPS_TYPE / GPS_TYPE2 present
    if ((params.GPS_TYPE ?? 1) > 0) {
        roles.gps_pri = { kind: "instance", message: "GPS", instance: 0 };
    }
    if ((params.GPS_TYPE2 ?? 0) > 0) {
        roles.gps_sec = { kind: "instance", message: "GPS", instance: 1 };
    }
    if ((params.RNGFND1_TYPE ?? 0) > 0) {
        roles.rfnd_main = { kind: "instance", message: "RFND", instance: 0 };
    }
    // VTOL Motors (§8.4: SERVOn_FUNCTION = 33..40 -> Motor1..Motor8)
    const motors = servos
        .filter((item) => item.fn >= 33 && item.fn <= 40)
        .sort((left, right) => left.fn - right.fn);
    if (motors.length > 0) {
        roles.vtol_all = {
            kind: "channels",
            message: "RCOU",
            instance: null,
            channels: motors.map((motor) => motor.channel)
        };
        motors.forEach((motor, idx) => {
            roles[`vtol_m${idx + 1}`] = {
                kind: "channels",
                message: "RCOU",
                instance: null,
                channels: [motor.channel]
            };
        });
        const qFrameClass = Math.round(params.Q_FRAME_CLASS ?? 0);
        const motorByNumber = new Map(motors.map((m) => [m.fn - 32, m.channel]));
        if (motors.length === 4 && (qFrameClass === 1 || qFrameClass === 0)) {
            // Standard ArduPilot Quad X: M1=FR, M2=BL, M3=FL, M4=BR
            const front = [motorByNumber.get(1), motorByNumber.get(3)].filter((c) => Boolean(c));
            const back = [motorByNumber.get(2), motorByNumber.get(4)].filter((c) => Boolean(c));
            if (front.length > 0)
                roles.vtol_front = { kind: "channels", message: "RCOU", instance: null, channels: front };
            if (back.length > 0)
                roles.vtol_back = { kind: "channels", message: "RCOU", instance: null, channels: back };
            notes.push(`Quad X (Q_FRAME_CLASS=${qFrameClass}) : vtol_front=[${front.join(",")}], vtol_back=[${back.join(",")}]`);
        }
        else if (motors.length === 8 && (qFrameClass === 4 || qFrameClass === 3)) {
            // ArduPilot OctaQuad / X8: M1..M4 & M5..M8 upper/lower proposition (validation manuelle requise)
            const upper = [1, 2, 3, 4].map((n) => motorByNumber.get(n)).filter((c) => Boolean(c));
            const lower = [5, 6, 7, 8].map((n) => motorByNumber.get(n)).filter((c) => Boolean(c));
            const front = [1, 3, 5, 7].map((n) => motorByNumber.get(n)).filter((c) => Boolean(c));
            const back = [2, 4, 6, 8].map((n) => motorByNumber.get(n)).filter((c) => Boolean(c));
            if (front.length > 0)
                roles.vtol_front = { kind: "channels", message: "RCOU", instance: null, channels: front };
            if (back.length > 0)
                roles.vtol_back = { kind: "channels", message: "RCOU", instance: null, channels: back };
            if (upper.length > 0)
                roles.vtol_upper = { kind: "channels", message: "RCOU", instance: null, channels: upper };
            if (lower.length > 0)
                roles.vtol_lower = { kind: "channels", message: "RCOU", instance: null, channels: lower };
            notes.push(`Octa coaxial (Q_FRAME_CLASS=${qFrameClass}) : vtol_upper=[${upper.join(",")}], vtol_lower=[${lower.join(",")}] (à valider manuellement)`);
        }
        else {
            notes.push(`${motors.length} moteurs VTOL détectés (${motors.map((m) => m.channel).join(", ")}), affectation avant/arrière à compléter manuellement.`);
        }
    }
    // Cruise throttle (§8.4: SERVOn_FUNCTION = 70)
    const throttle = servos.find((item) => item.fn === 70);
    if (throttle) {
        notes.push(`Moteur croisière (SERVOn_FUNCTION=70) détecté sur ${throttle.channel}.`);
    }
    // Control surfaces (§8.4: SERVOn_FUNCTION = 4, 19, 21, 77..80)
    const controls = servos.filter((item) => CONTROL_SURFACE_FUNCTIONS.has(item.fn));
    if (controls.length > 0) {
        const aileron = controls.find((c) => c.fn === 4) ?? controls[0];
        roles.ctrl_1 = { kind: "channels", message: "RCOU", instance: null, channels: [aileron.channel] };
        const pair = controls
            .filter((c) => c.channel !== aileron.channel)
            .slice(0, 2)
            .map((c) => c.channel);
        if (pair.length >= 1) {
            roles.ctrl_pair = { kind: "channels", message: "RCOU", instance: null, channels: pair };
        }
        notes.push(`Surfaces de contrôle : ctrl_1=[${aileron.channel}]${pair.length ? `, ctrl_pair=[${pair.join(",")}]` : ""}`);
    }
    // DroneCAN ESC telemetry (§8.4: CAN_D1_UC_ESC_BM / CAN_D2_UC_ESC_BM)
    const escMask1 = params.CAN_D1_UC_ESC_BM ?? 0;
    const escMask2 = params.CAN_D2_UC_ESC_BM ?? 0;
    const escCandidates = [...new Set([...setBits(escMask1), ...setBits(escMask2)])].sort((a, b) => a - b);
    const motorBits = new Set(motors.map((motor) => motor.index - 1));
    const escInstances = motorBits.size > 0 && escCandidates.some((c) => motorBits.has(c))
        ? escCandidates.filter((bit) => motorBits.has(bit))
        : escCandidates;
    if (escInstances.length > 0) {
        const binding = { kind: "instances", message: "ESC", instances: escInstances };
        roles.esc_vtol = binding;
        notes.push(`esc_vtol → ESC[${escInstances.join(",")}]`);
    }
    return { roles, notes };
}
export function suggestProfileForLog(profiles, parameters, currentProfileId) {
    const qFrameClass = parameters.Q_FRAME_CLASS;
    const motorCount = servoChannels(parameters).filter((s) => s.fn >= 33 && s.fn <= 40).length;
    if (typeof qFrameClass !== "number" && motorCount === 0)
        return null;
    let best = null;
    for (const profile of profiles) {
        let score = 0;
        const reasons = [];
        if (typeof qFrameClass === "number" && Math.round(qFrameClass) === profile.frame.qFrameClass) {
            score += 2;
            reasons.push(`Q_FRAME_CLASS=${Math.round(qFrameClass)}`);
        }
        if (motorCount > 0 && motorCount === profile.frame.vtolMotors) {
            score += 1;
            reasons.push(`${motorCount} moteurs VTOL`);
        }
        if (score > 0 && (!best || score > best.score)) {
            best = { id: profile.id, score, reasons };
        }
    }
    if (!best || best.id === currentProfileId)
        return null;
    return {
        profileId: best.id,
        reason: best.reasons.join(", ")
    };
}
//# sourceMappingURL=role-derivation.js.map