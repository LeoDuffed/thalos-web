import test from "node:test"
import assert from "node:assert/strict"
import { parseUartSnapshot } from "../src/lib/uart.ts"
import { parseUartSensors, radarSourceLabel } from "../src/lib/uart-sensors.ts"
import { getReadingState } from "../src/lib/telemetry.ts"

const now = 1_800_000_000_000
const session = "0123456789abcdef"
const frame = "T1 x=101 y=233 v=-4 src=3 | T2 x=-1022 y=1481 v=-8 src=2"
const motors = "A: rpm=52.9 u=219 I=60.0 | B: rpm=149.3 u=76 I=-35.1"
function packet(sequence, text, receivedAt = now, packetSession = session) {
  const data = Buffer.from(text)
  return { session: packetSession, sequence, receivedAt, encoding: "base64", byteLength: data.length, data: data.toString("base64") }
}
function snapshot(packets) {
  return parseUartSnapshot({ status: { session, updatedAt: now, lastReceivedAt: now, lastSequence: 1,
    receivedBytes: 100, publishedBytes: 100, droppedBytes: 0, uartErrors: 0, queueDepth: 0 },
    chunks: Object.fromEntries(packets.map(p => [p.sequence % 128, p])) })
}
function parse(text) { return parseUartSensors(snapshot([packet(1, text)])) }

test("interpreta las coordenadas reales fusionadas, el signo y el origen sin inventar resolucion", () => {
  const reading = parse(frame + "\r\n").radar
  assert.equal(reading.valid, true)
  assert.equal(reading.targets.length, 2)
  assert.deepEqual(reading.targets.map(t => [t.slot, t.xMm, t.yMm, t.speedCms, t.radarSource, t.resolutionMm]),
    [[1, 101, 233, -4, 3, null], [2, -1022, 1481, -8, 2, null]])
  assert.ok(Math.abs(reading.targets[0].distanceM - Math.hypot(101, 233) / 1000) < 1e-9)
  assert.equal(radarSourceLabel(3), "LD1 + LD2")
  assert.equal(radarSourceLabel(1), "LD1")
  assert.equal(radarSourceLabel(2), "LD2")
})
test("acepta seis objetivos de la fusion aunque crucen bloques", () => {
  const text = Array.from({ length: 6 }, (_, i) => `T${i + 1} x=${i * 100} y=1000 v=0 src=${i % 3 + 1}`).join(" | ") + "\n"
  const result = parseUartSensors(snapshot([packet(1, text.slice(0, 95)), packet(2, text.slice(95))]))
  assert.equal(result.radar.valid, true)
  assert.deepEqual(result.radar.targets.map(t => t.slot), [1, 2, 3, 4, 5, 6])
})
test("reconstruye cada posible corte de una linea y CRLF antes de interpretarla", () => {
  const text = frame + "\r\nHeartbeat!!\r\n"
  for (let split = 1; split < text.length; split++) {
    const result = parseUartSensors(snapshot([packet(1, text.slice(0, split)), packet(2, text.slice(split))]))
    assert.equal(result.radar.targets[1].xMm, -1022, `corte ${split}`)
    assert.equal(result.pcbHeartbeatAt, now)
  }
  assert.equal(parse(frame).radar, null)
})
test("distingue cero objetivos de radar sin datos y de mensajes ajenos", () => {
  const empty = parse("sin blancos\r\n").radar
  assert.equal(empty.valid, true)
  assert.deepEqual(empty.targets, [])
  assert.equal(parse("radar sin datos\n").radar.valid, false)
  assert.equal(parse("Heartbeat!!\n[ESP] hola\n").radar, null)
})
test("rechaza tramas truncadas, duplicadas, con huecos o con valores fuera del formato", () => {
  for (const text of ["T1 x=1 y=2 v=3 src=", "T1 x=1 y=2 v=3 src=0", "T1 x=40000 y=2 v=3 src=1",
    "T1 x=1 y=2 v=3 src=1 | T1 x=1 y=2 v=3 src=2", "T2 x=1 y=2 v=3 src=2", frame + " | ",
    "T1 x=nan y=2 v=3 src=1", "T1 x=1 y=2 v=3 src=1 | T7 x=1 y=2 v=3 src=1"]) {
    const reading = parse(text + "\n").radar
    assert.equal(reading.valid, false, text)
    assert.deepEqual(reading.targets, [])
  }
})
test("sin datos o una trama corrupta invalidan inmediatamente las coordenadas anteriores", () => {
  assert.equal(parse(frame + "\nradar sin datos\n").radar.valid, false)
  assert.equal(parse(frame + "\nT1 x=5 y=6 v=7 src=\n").radar.valid, false)
  assert.deepEqual(parse(frame + "\nsin blancos\n").radar.targets, [])
})
test("no confunde fragmentos de un historial circular o bloques perdidos con tramas nuevas", () => {
  assert.equal(parseUartSensors(snapshot([packet(130, frame + "\n")])).radar, null)
  const circular = parseUartSensors(snapshot([packet(130, "cola de una linea\n" + frame + "\n")]))
  assert.equal(circular.radar.valid, true)
  const gap = parseUartSensors(snapshot([packet(1, "T1 x="), packet(3, "101 y=233 v=0 src=3\n" + frame + "\n")]))
  assert.equal(gap.radar.targets[1].speedCms, -8)
  assert.equal(parseUartSensors(snapshot([packet(1, "T1 x="), packet(3, "101 y=233 v=0 src=3\n")])).radar, null)
})
test("los latidos mantienen su propia hora y no vuelven vigente un radar viejo", () => {
  const parsed = parseUartSensors(snapshot([packet(1, frame + "\n", now - 6000), packet(2, "Heartbeat!!\n", now)]))
  assert.equal(parsed.pcbHeartbeatAt, now)
  assert.equal(parsed.radar.updatedAt, now - 6000)
  assert.equal(getReadingState(parsed.radar, { lastSeenAt: now }, now, true).current, false)
  assert.deepEqual(getReadingState(parsed.radar, { lastSeenAt: now }, now, true).targets, [])
})
test("muestra los valores reales de motores y descarta NaN, incompletos y mensajes de otro arranque", () => {
  const result = parse(motors + "\n")
  assert.deepEqual(result.motors.a, { rpm: 52.9, output: 219, integral: 60 })
  assert.deepEqual(result.motors.b, { rpm: 149.3, output: 76, integral: -35.1 })
  assert.equal(parse(motors).motors, null)
  assert.equal(parse(motors.replace("52.9", "nan") + "\n").motors, null)
  assert.equal(parse(motors.replace("52.9", "nan") + "\n").motorIssue !== null, true)
  assert.equal(parseUartSensors(snapshot([packet(1, frame + "\n", now, "ffffffffffffffff")])).radar, null)
})
