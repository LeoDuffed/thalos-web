import test from "node:test"
import assert from "node:assert/strict"
import { getRobotStopSummary } from "../src/lib/robot-motion.ts"
import { emptyVlDistances } from "../src/lib/vl-distances.ts"

const now = 1_800_000_000_000
const status = { lastSeenAt: now, firmware: "test", wifiRssiDbm: -45 }
function distances(values = {}, updatedAt = now) {
  return Object.assign(emptyVlDistances(), Object.fromEntries(Object.entries(values).map(([id, cm]) =>
    [id, { distanceMm: cm === null ? null : cm * 10, updatedAt }])))
}
function radar(x = 0, y = 2000, changes = {}) {
  return { source: "sensor", updatedAt: now, sequence: 1, valid: true, issue: null,
    targets: [{ slot: 1, xMm: x, yMm: y, speedCms: 0, resolutionMm: null,
      radarSource: 1, distanceM: Math.hypot(x, y) / 1000, angleDeg: 0 }], ...changes }
}
function state(vl = {}, ld = null) { return getRobotStopSummary(distances(vl), ld, status, now, true) }

test("el VL central activa su motivo exactamente a 10 cm o menos", () => {
  assert.equal(state({ center: 10 }).value, "VL · Centro")
  assert.equal(state({ center: 9.9 }).value, "VL · Centro")
  assert.equal(state({ center: 0 }).value, "VL · Centro")
  assert.equal(state({ center: 10.1 }).value, "Sin detección")
})

test("cada VL lateral activa su propio motivo a 5 cm o menos", () => {
  for (const [id, label] of [["left", "VL · Izquierdo"], ["right", "VL · Derecho"]]) {
    assert.equal(state({ [id]: 5 }).value, label)
    assert.equal(state({ [id]: 4.9 }).value, label)
    assert.equal(state({ [id]: 5.1 }).value, "Sin detección")
  }
})

test("prioriza centro, izquierdo y derecho antes de un objetivo LD cercano", () => {
  assert.equal(state({ center: 10, left: 1, right: 1 }, radar(0, 500)).value, "VL · Centro")
  assert.equal(state({ center: 10.1, left: 5, right: 5 }, radar(0, 500)).value, "VL · Izquierdo")
  assert.equal(state({ center: 10.1, left: 5.1, right: 5 }, radar(0, 500)).value, "VL · Derecho")
})

test("LD activa el motivo a 2 m o menos solo si ningun VL esta dentro de su umbral", () => {
  assert.equal(state({}, radar(0, 2000)).value, "LD")
  assert.equal(state({ center: 10.1, left: 5.1, right: 5.1 }, radar(0, 1999)).value, "LD")
  assert.equal(state({}, radar(0, 2001)).value, "Sin detección")
  assert.equal(state({}, radar(1200, 1600)).value, "LD")
  assert.equal(state({}, radar(1201, 1600)).value, "Sin detección")
})

test("usa el objetivo LD mas cercano y una trama actual de cero objetivos quita el motivo", () => {
  const multiple = radar(0, 3000)
  multiple.targets.push(radar(0, 1500).targets[0])
  assert.equal(state({}, multiple).value, "LD")
  assert.equal(state({}, radar(0, 0, { targets: [] })).value, "Sin detección")
})

test("las lecturas viejas, invalidas, simuladas o desconectadas no activan motivos", () => {
  assert.equal(getRobotStopSummary(distances({ center: 1 }, now - 5001), radar(), status, now, true).value, "LD")
  assert.equal(state({}, radar(0, 100, { updatedAt: now - 5001 })).value, "Sin datos")
  assert.equal(state({}, radar(0, 100, { source: "simulated" })).value, "Sin datos")
  assert.equal(state({}, radar(0, 100, { valid: false })).value, "Sin datos")
  assert.equal(getRobotStopSummary(distances({ center: 1 }), radar(), status, now, false).value, "Sin datos")
  assert.equal(state({ center: null }).value, "Sin datos")
})
