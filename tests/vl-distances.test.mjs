import test from "node:test"
import assert from "node:assert/strict"
import { parseUartSnapshot } from "../src/lib/uart.ts"
import { parseUartSensors } from "../src/lib/uart-sensors.ts"
import { emptyVlDistances, retainVlDistances, vlDistanceCm } from "../src/lib/vl-distances.ts"

const now = 1_800_000_000_000
const session = "0123456789abcdef"
const status = { lastSeenAt: now, firmware: "test", wifiRssiDbm: -45 }
function parse(parts, { first = 1, packetSession = session } = {}) {
  const chunks = []
  for (const part of parts) {
    const bytes = Buffer.from(part)
    for (let offset = 0; offset < bytes.length; offset += 192) {
      const block = bytes.subarray(offset, offset + 192)
      chunks.push({ session: packetSession, sequence: first + chunks.length, receivedAt: now,
        encoding: "base64", data: block.toString("base64"), byteLength: block.length })
    }
  }
  return parseUartSensors(parseUartSnapshot({ status: { session, updatedAt: now, lastReceivedAt: now,
    lastSequence: chunks.at(-1)?.sequence ?? 0, receivedBytes: 1000, publishedBytes: 1000,
    droppedBytes: 0, uartErrors: 0, queueDepth: 0 },
    chunks: Object.fromEntries(chunks.map(chunk => [chunk.sequence % 128, chunk])) })).vlDistances
}

test("asigna los tres VL por su nombre, conserva el cero y muestra centimetros", () => {
  const readings = parse(["VL Centro: 125 mm | edad=20 ms\r\nVL Izquierdo: 0 mm | edad=0 ms\r\nVL Derecho: 50 mm | edad=10 ms\r\n"])
  assert.equal(vlDistanceCm(readings.center, status, now, true), 12.5)
  assert.equal(vlDistanceCm(readings.left, status, now, true), 0)
  assert.equal(vlDistanceCm(readings.right, status, now, true), 5)
  assert.equal(readings.center.updatedAt, now - 20)
})

test("reconstruye cada corte UART y no acepta la ultima linea incompleta", () => {
  const text = "VL Centro: 100 mm | edad=5 ms\r\n"
  for (let split = 1; split < text.length; split++) {
    assert.equal(parse([text.slice(0, split), text.slice(split)]).center?.distanceMm, 100)
  }
  assert.equal(parse([text.slice(0, -1)]).center, null)
})

test("un error actual borra la distancia de ese VL sin borrar las otras dos", () => {
  const initial = "VL Centro: 100 mm | edad=0 ms\nVL Izquierdo: 40 mm | edad=0 ms\nVL Derecho: 50 mm | edad=0 ms\n"
  for (const diagnostic of ["sin muestra reciente | HAL=3 err=0", "sin lectura | edad=-1 ms HAL=1 err=0 I2C=NACK addr=0x30 reg=0x0000 id=0x00",
    "lectura caducada | edad=600 ms HAL=0 err=0", "sin distancia valida | edad=5 ms HAL=0 err=13"]) {
    const result = parse([initial, `VL Centro: ${diagnostic}\n`])
    assert.equal(result.center.distanceMm, null)
    assert.equal(result.left.distanceMm, 40)
    assert.equal(result.right.distanceMm, 50)
  }
})

test("rechaza valores invalidos y muestras que la PCB ya considera caducadas", () => {
  for (const text of ["65535 mm | edad=0 ms", "-1 mm | edad=0 ms", "nan mm | edad=0 ms",
    "10.5 mm | edad=0 ms", "100 mm | edad=-1 ms", "100 mm | edad=501 ms"]) {
    assert.equal(parse([`VL Centro: ${text}\n`]).center.distanceMm, null, text)
  }
  assert.equal(parse(["VL Centro: 100 mm | edad=500 ms\n"]).center.distanceMm, 100)
})

test("la falta de datos, la desconexion y una lectura vieja se muestran sin deteccion", () => {
  const current = parse(["VL Centro: 100 mm | edad=0 ms\n"]).center
  assert.equal(vlDistanceCm(null, status, now, true), null)
  assert.equal(vlDistanceCm(current, status, now, false), null)
  assert.equal(vlDistanceCm(current, { ...status, lastSeenAt: now - 16000 }, now, true), null)
  assert.equal(vlDistanceCm(current, { ...status, lastSeenAt: now + 5001 }, now + 5001, true), null)
  assert.equal(vlDistanceCm(current, status, now - 2001, true), null)
})

test("los otros sensores y los latidos no renuevan la captura de un VL", () => {
  const previous = parse(["VL Centro: 100 mm | edad=0 ms\n"])
  const incoming = parse(["VL Izquierdo: 30 mm | edad=0 ms\nHeartbeat!!\n"])
  const retained = retainVlDistances(previous, incoming, true)
  assert.equal(retained.center, previous.center)
  assert.equal(retained.left.distanceMm, 30)
  const failed = parse(["VL Centro: sin lectura | HAL=3\n"])
  assert.equal(retainVlDistances(retained, failed, true).center.distanceMm, null)
  assert.deepEqual(retainVlDistances(retained, emptyVlDistances(), false), emptyVlDistances())
})

test("descarta bloques de otra sesion y la cola inicial del historial circular", () => {
  const text = "VL Centro: 100 mm | edad=0 ms\n"
  assert.equal(parse([text], { packetSession: "ffffffffffffffff" }).center, null)
  assert.equal(parse([text], { first: 130 }).center, null)
  assert.equal(parse(["cola anterior\n" + text], { first: 130 }).center.distanceMm, 100)
})
