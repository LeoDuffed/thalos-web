import test from "node:test"
import assert from "node:assert/strict"
import { parseUartSnapshot } from "../src/lib/uart.ts"
import { emptyUartThermal, parseUartThermal, retainUartThermal } from "../src/lib/uart-thermal.ts"
import { getThermalReadingState } from "../src/lib/thermal.ts"

const now = 1_800_000_000_000
const session = "0123456789abcdef"
const pixels = Array.from({ length: 64 }, (_, i) => i === 0 ? -25 : i === 1 ? 0 : 2000 + i * 25)
const frame = (sequence = 1, age = 12, values = pixels) =>
  `AMG8831 seq=${sequence} age=${age} ms pixels_cc=${JSON.stringify(values)}\r\n`

function packets(parts, first = 1, receivedAt = now, packetSession = session) {
  const all = []
  for (const part of parts) {
    const bytes = Buffer.from(part)
    for (let offset = 0; offset < bytes.length; offset += 192) {
      const chunk = bytes.subarray(offset, offset + 192)
      all.push({ session: packetSession, sequence: first + all.length, receivedAt,
        encoding: "base64", byteLength: chunk.length, data: chunk.toString("base64") })
    }
  }
  return all
}
function snapshot(chunks, activeSession = session, updatedAt = now) {
  return parseUartSnapshot({
    status: { session: activeSession, updatedAt, lastReceivedAt: updatedAt,
      lastSequence: chunks.at(-1)?.sequence ?? 0, receivedBytes: 1000,
      publishedBytes: 1000, droppedBytes: 0, uartErrors: 0, queueDepth: 0 },
    chunks: Object.fromEntries(chunks.map(chunk => [chunk.sequence % 128, chunk])),
  })
}
function parse(text) { return parseUartThermal(snapshot(packets([text]))) }

test("reconstruye 64 pixeles reales entre bloques base64 y convierte centesimas una vez", () => {
  const result = parse("VL Centro: 42 mm | edad=10 ms\r\n" + frame())
  assert.equal(result.issue, null)
  assert.equal(result.reading.updatedAt, now - 12)
  assert.equal(result.reading.sequence, 1)
  assert.deepEqual(result.reading.pixels, pixels.map(value => value / 100))
  assert.deepEqual(parse(frame(2, 0, Array(64).fill(0))).reading.pixels, Array(64).fill(0))
  assert.equal(parse(frame(3, 0, [-51200, 51175, ...pixels.slice(2)])).reading.pixels[0], -512)
})

test("acepta cada posible corte de una trama completa, incluidos CR y LF", () => {
  const text = frame()
  for (let split = 1; split < text.length; split++) {
    const result = parseUartThermal(snapshot(packets([text.slice(0, split), text.slice(split)])))
    assert.deepEqual(result.reading?.pixels, pixels.map(value => value / 100), `corte ${split}`)
  }
  assert.equal(parse(text.slice(0, -1)).reading, null)
})

test("la maxima, los VL y los latidos no fabrican ni renuevan una matriz", () => {
  const result = parse("VL Derecho: 40 mm | edad=0 ms\nAMG: max=35.00 C | edad=5 ms\nHeartbeat!!\n")
  assert.equal(result.reading, null)
  assert.equal(result.messageAt, null)
  assert.equal(result.issue, null)
})

test("rechaza arreglos incompletos, unidades ambiguas, limites y valores invalidos", () => {
  const invalid = [frame(1, 0, pixels.slice(1)), frame(1, 0, [...pixels, 2500]),
    frame(1, 0, [null, ...pixels.slice(1)]), frame(1, 0, ["2500", ...pixels.slice(1)]),
    frame(1, 0, [2500.5, ...pixels.slice(1)]), frame(1, 0, [-51201, ...pixels.slice(1)]),
    frame(1, 0, [51176, ...pixels.slice(1)]), frame(4_294_967_296), frame(1, -1),
    frame(1, 4_294_967_296), frame().replace("pixels_cc=", "pixels_c="),
    "AMG8831 seq=1 age=0 ms pixels_cc=[2200,\n"]
  for (const text of invalid) {
    const result = parse(text)
    assert.equal(result.reading, null, text)
    assert.ok(result.issue, text)
  }
})

test("descarta tramas cruzadas por bloques perdidos y la cola inicial del anillo", () => {
  const text = frame()
  const broken = packets([text])
  broken[1].sequence++
  assert.equal(parseUartThermal(snapshot(broken)).reading, null)
  assert.equal(parseUartThermal(snapshot(packets([text], 130))).reading, null)
  const recovered = parseUartThermal(snapshot(packets(["cola anterior\n" + text], 130)))
  assert.deepEqual(recovered.reading.pixels, pixels.map(value => value / 100))
})

test("una lectura fallida conserva la ultima matriz como referencia sin cambiar su hora", () => {
  let state = retainUartThermal(emptyUartThermal(), snapshot(packets([frame()])))
  const reading = state.reading
  state = retainUartThermal(state, snapshot(packets(["fragmento\nAMG: sin muestra reciente | HAL=3\n"], 130, now + 1000)))
  assert.equal(state.reading, reading)
  assert.match(state.issue, /muestra reciente/)
  const heartbeat = snapshot(packets(["fragmento\nHeartbeat!!\n"], 260, now + 6000))
  state = retainUartThermal(state, heartbeat)
  assert.equal(state.reading, reading)
  assert.ok(state.issue)
  assert.equal(getThermalReadingState(state.reading, now + 6000, now + 6000, true).current, false)
  state = retainUartThermal(state, snapshot(packets(["fragmento\n" + frame(1)], 390, now + 7000)))
  assert.equal(state.issue, null)
  assert.equal(state.reading.updatedAt, now + 7000 - 12)
})

test("no mezcla una matriz de la sesion anterior ni acepta bloques de otra ESP", () => {
  const previous = retainUartThermal(emptyUartThermal(), snapshot(packets([frame()])))
  const other = "ffffffffffffffff"
  const reset = retainUartThermal(previous, snapshot(packets(["Heartbeat!!\n"], 1, now + 1000, other), other))
  assert.equal(reset.reading, null)
  assert.equal(reset.session, other)
  assert.equal(parseUartThermal(snapshot(packets([frame()], 1, now, other))).reading, null)
})
