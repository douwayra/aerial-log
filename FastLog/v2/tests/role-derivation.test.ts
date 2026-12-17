import { describe, expect, it } from "vitest"
import { deriveRolesFromParameters } from "../src/roles/role-derivation.js"

describe("automatic role derivation (§8.4)", () => {
  it("proposes Quad X motors, batteries, airspeeds, controls and DroneCAN ESCs", () => {
    const proposal = deriveRolesFromParameters({
      Q_FRAME_CLASS: 1,
      BATT_MONITOR: 8,
      BATT2_MONITOR: 8,
      ARSPD_TYPE: 2,
      ARSPD2_TYPE: 8,
      ARSPD_PRIMARY: 1,
      CAN_D1_UC_ESC_BM: 15,
      SERVO1_FUNCTION: 4,
      SERVO2_FUNCTION: 19,
      SERVO3_FUNCTION: 70,
      SERVO4_FUNCTION: 21,
      SERVO5_FUNCTION: 33,
      SERVO6_FUNCTION: 34,
      SERVO7_FUNCTION: 35,
      SERVO8_FUNCTION: 36
    })

    expect(proposal.roles.bat_cruise).toEqual({ kind: "instance", message: "BAT", instance: 0 })
    expect(proposal.roles.bat_vtol).toEqual({ kind: "instance", message: "BAT", instance: 1 })
    expect(proposal.roles.arsp_pri).toEqual({ kind: "instance", message: "ARSP", instance: 1 })
    expect(proposal.roles.arsp_sec).toEqual({ kind: "instance", message: "ARSP", instance: 0 })
    expect(proposal.roles.vtol_all).toEqual({
      kind: "channels",
      message: "RCOU",
      instance: null,
      channels: ["C5", "C6", "C7", "C8"]
    })
    expect(proposal.roles.vtol_front).toEqual({
      kind: "channels",
      message: "RCOU",
      instance: null,
      channels: ["C5", "C7"]
    })
    expect(proposal.roles.vtol_back).toEqual({
      kind: "channels",
      message: "RCOU",
      instance: null,
      channels: ["C6", "C8"]
    })
    expect(proposal.roles.esc_vtol).toEqual({
      kind: "instances",
      message: "ESC",
      instances: [0, 1, 2, 3]
    })
    expect(proposal.roles.ctrl_1).toEqual({
      kind: "channels",
      message: "RCOU",
      instance: null,
      channels: ["C1"]
    })
  })

  it("proposes Octa coaxial upper/lower groups and DroneCAN ESCs across CAN1/CAN2 when 8 motors and Q_FRAME_CLASS=4", () => {
    const proposal = deriveRolesFromParameters({
      Q_FRAME_CLASS: 4,
      CAN_D1_UC_ESC_BM: 244,
      CAN_D2_UC_ESC_BM: 245760,
      SERVO3_FUNCTION: 70,
      SERVO5_FUNCTION: 33,
      SERVO6_FUNCTION: 34,
      SERVO7_FUNCTION: 35,
      SERVO8_FUNCTION: 36,
      SERVO15_FUNCTION: 37,
      SERVO16_FUNCTION: 38,
      SERVO17_FUNCTION: 39,
      SERVO18_FUNCTION: 40
    })

    expect(proposal.roles.vtol_upper).toEqual({
      kind: "channels",
      message: "RCOU",
      instance: null,
      channels: ["C5", "C6", "C7", "C8"]
    })
    expect(proposal.roles.vtol_lower).toEqual({
      kind: "channels",
      message: "RCOU",
      instance: null,
      channels: ["C15", "C16", "C17", "C18"]
    })
    expect(proposal.roles.esc_vtol).toEqual({
      kind: "instances",
      message: "ESC",
      instances: [4, 5, 6, 7, 14, 15, 16, 17]
    })
  })
})
