import test from "node:test"
import assert from "node:assert/strict"
import { retainRadarDetection, selectRadarReading, RADAR_HOLD_MS } from "../src/lib/radar-persistence.ts"
import { parseUartSensors } from "../src/lib/uart-sensors.ts"
import { parseUartSnapshot } from "../src/lib/uart.ts"
import { getReadingState } from "../src/lib/telemetry.ts"

const now = 1_800_000_000_000
const session = "0123456789abcdef"
const status = { lastSeenAt: now, firmware: null, wifiRssiDbm: null }
const point = { slot: 1, xMm: 101, yMm: 233, speedCms: -4, resolutionMm: null, radarSource: 3, distanceM: 0.254, angleDeg: 23.4 }
const reading = (changes = {}) => ({ source: "sensor", updatedAt: now, sequence: 1, targets: [point], valid: true, issue: null, ...changes })
const empty = (updatedAt = now) => reading({ updatedAt, targets: [] })
const cache = () => retainRadarDetection(null, reading(), session)

test("conserva la deteccion ante una o dos mediciones vacias y recupera coordenadas enseguida", () => {
  let retained = cache()
  for (const elapsed of [100, 300]) {
    retained = retainRadarDetection(retained, null, session)
    const displayed = selectRadarReading(empty(now + elapsed), retained, session, status, now + elapsed, true)
    assert.equal(displayed.holding, true)
    assert.equal(displayed.reading.targets.length, 1)
    assert.equal(displayed.reading.updatedAt, now)
    assert.equal(getReadingState(displayed.reading, status, now + elapsed, true).current, true)
  }
  const moved = reading({ updatedAt: now + 400, sequence: 2, targets: [{ ...point, xMm: 150 }] })
  const recovered = selectRadarReading(moved, retained, session, status, now + 400, true)
  assert.equal(recovered.holding, false)
  assert.equal(recovered.reading.targets[0].xMm, 150)
  assert.equal(retainRadarDetection(retained, moved, session).reading, moved)
})
test("muchos reportes vacios y releer el historial no prolongan la retencion", () => {
  let retained = cache()
  for (const elapsed of [100, 500, 1000, RADAR_HOLD_MS]) {
    retained = retainRadarDetection(retained, reading(), session)
    assert.equal(retained.reading.updatedAt, now)
    assert.equal(selectRadarReading(empty(now + elapsed), retained, session, status, now + elapsed, true).holding, true)
  }
  const clear = empty(now + RADAR_HOLD_MS + 1)
  const expired = selectRadarReading(clear, retained, session, status, now + RADAR_HOLD_MS + 1, true)
  assert.equal(expired.holding, false)
  assert.deepEqual(expired.reading.targets, [])
})
test("un error aislado de lectura se suaviza y un error sostenido se muestra", () => {
  const bad = reading({ valid: false, targets: [], issue: "radar sin datos" })
  assert.equal(selectRadarReading(bad, cache(), session, status, now + 300, true).holding, true)
  const expired = selectRadarReading(bad, cache(), session, status, now + RADAR_HOLD_MS + 1, true)
  assert.equal(expired.holding, false)
  assert.equal(expired.reading.issue, "radar sin datos")
})
test("una desconexion, una ESP caducada o un cambio de sesion no mantienen objetivos", () => {
  const retained = cache()
  assert.equal(selectRadarReading(empty(), retained, session, status, now + 100, false).holding, false)
  assert.equal(selectRadarReading(empty(), retained, session, { ...status, lastSeenAt: 0 }, now + 100, true).holding, false)
  assert.equal(selectRadarReading(empty(), retained, "ffffffffffffffff", status, now + 100, true).holding, false)
  assert.equal(retainRadarDetection(retained, null, "ffffffffffffffff"), null)
  assert.equal(retainRadarDetection(retained, null, null), null)
})
test("no crea detecciones al arrancar con cero objetivos ni admite relojes futuros", () => {
  assert.equal(retainRadarDetection(null, empty(), session), null)
  assert.equal(selectRadarReading(empty(), null, session, status, now, true).holding, false)
  assert.equal(selectRadarReading(null, null, session, status, now, true).reading, null)
  const future = retainRadarDetection(null, reading({ updatedAt: now + 60000 }), session)
  assert.equal(selectRadarReading(empty(), future, session, status, now, true).holding, false)
})
test("sin nuevos reportes el radar conserva su caducidad original", () => {
  const last = reading()
  const displayed = selectRadarReading(last, cache(), session, { ...status, lastSeenAt: now + 6000 }, now + 6000, true)
  assert.equal(displayed.holding, false)
  assert.equal(getReadingState(displayed.reading, { ...status, lastSeenAt: now + 6000 }, now + 6000, true).current, false)
})
test("recupera una deteccion seguida de sin blancos dentro del mismo lote UART", () => {
  const bytes = Buffer.from("T1 x=101 y=233 v=-4 src=3\r\nsin blancos\r\n")
  const uart = parseUartSnapshot({ status: { session, updatedAt: now, lastReceivedAt: now, lastSequence: 1,
    receivedBytes: bytes.length, publishedBytes: bytes.length, droppedBytes: 0, uartErrors: 0, queueDepth: 0 },
    chunks: { 1: { session, sequence: 1, receivedAt: now, encoding: "base64", byteLength: bytes.length, data: bytes.toString("base64") } } })
  const parsed = parseUartSensors(uart)
  assert.deepEqual(parsed.radar.targets, [])
  assert.equal(parsed.lastDetection.targets.length, 1)
  const retained = retainRadarDetection(null, parsed.lastDetection, session)
  assert.equal(selectRadarReading(parsed.radar, retained, session, status, now + 100, true).holding, true)
})
test("una muestra anterior no reemplaza la ultima deteccion conservada", () => {
  const retained = cache()
  assert.equal(retainRadarDetection(retained, reading({ updatedAt: now - 100 }), session), retained)
})
