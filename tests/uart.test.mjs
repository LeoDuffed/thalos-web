import test from "node:test"
import assert from "node:assert/strict"
import { parseUartPacket, parseUartSnapshot, parseUartStatus, parseUartHeartbeat, buildUartLines, UART_HEARTBEAT_MESSAGE } from "../src/lib/uart.ts"

const session = "0123456789abcdef"
const time = 1_800_000_000_000
const raw = (sequence, bytes, changes = {}) => ({ session, sequence, receivedAt: time + sequence, encoding: "base64",
  byteLength: bytes.length, data: Buffer.from(bytes).toString("base64"), ...changes })
const packet = (sequence, text) => parseUartPacket(raw(sequence, Buffer.from(text)))
const status = (changes = {}) => ({ session, updatedAt: time, lastReceivedAt: time, lastSequence: 3,
  receivedBytes: 100, publishedBytes: 100, droppedBytes: 0, uartErrors: 0, queueDepth: 0, ...changes })

test("preserva todos los bytes incluyendo NUL, controles y binarios", () => {
  const bytes = Uint8Array.from([0, 255, 13, 10, 27, 127])
  assert.deepEqual(parseUartPacket(raw(1, bytes)).bytes, bytes)
  assert.equal(buildUartLines([parseUartPacket(raw(1, [65, 0, 66, 10]))])[0].text, "A\\x00B")
})
test("rechaza paquetes corruptos y base64 que no coincide con el numero de bytes", () => {
  for (const change of [{ encoding: "text" }, { session: "bad" }, { sequence: -1 }, { sequence: 2 ** 32 },
    { data: "?" }, { data: "AB==" }, { byteLength: 9 }, { data: "", byteLength: 0 },
    { receivedAt: 0 }, { receivedAt: NaN }]) assert.equal(parseUartPacket(raw(1, [65], change)), null)
  assert.equal(parseUartPacket(raw(1, Buffer.alloc(193))), null)
})
test("ordena slots circulares y evita mezclar el arranque anterior de la ESP", () => {
  const chunks = { 127: raw(127, [65]), 0: raw(128, [66]), 1: raw(129, [67]), 2: raw(2, [68], { session: "ffffffffffffffff" }) }
  const parsed = parseUartSnapshot({ status: status(), chunks })
  assert.deepEqual(parsed.packets.map(packet => packet.sequence), [127, 128, 129])
  assert.equal(parsed.invalidPackets, 0)
  const sparse = []
  sparse[1] = raw(1, [65])
  assert.equal(parseUartSnapshot({ status: status(), chunks: sparse }).packets.length, 1)
  assert.equal(parseUartSnapshot({ status: status(), chunks: { 128: raw(128, [65]), "01": raw(1, [65]) } }).invalidPackets, 2)
})
test("reconstruye CRLF y UTF-8 partidos sin juntar bloques perdidos", () => {
  const bytes = Buffer.from("Hola ñ\r\nsegunda\n")
  const a = parseUartPacket(raw(1, bytes.subarray(0, 6)))
  const b = parseUartPacket(raw(2, bytes.subarray(6, 8)))
  const c = parseUartPacket(raw(3, bytes.subarray(8)))
  assert.deepEqual(buildUartLines([c, a, b]).map(line => line.text), ["Hola ñ", "segunda"])
  const lines = buildUartLines([packet(1, "parte"), packet(3, "otra\n")])
  assert.equal(lines[0].text, "parte")
  assert.equal(lines[1].gap, true)
  assert.equal(lines[2].text, "otra")
})
test("muestra texto sin salto de linea y conserva blancos", () => {
  assert.deepEqual(buildUartLines([packet(1, "  hola  ")]).map(line => [line.text, line.partial]), [["  hola  ", true]])
  assert.deepEqual(buildUartLines([packet(1, "\n\n")]).map(line => line.text), ["", ""])
  assert.equal(buildUartLines([packet(1, "<script>alert(1)</script>\n")])[0].text, "<script>alert(1)</script>")
})
test("el historial visible se limita a 200 lineas y valida el estado", () => {
  const packets = Array.from({ length: 128 }, (_, i) => packet(i, "uno\ndos\n"))
  assert.equal(buildUartLines(packets).length, 200)
  assert.ok(parseUartStatus(status()))
  for (const change of [{ queueDepth: 65 }, { droppedBytes: -1 }, { lastReceivedAt: -1 }, { updatedAt: 0 }, { session: "x" }])
    assert.equal(parseUartStatus(status(change)), null)
  assert.equal(parseUartSnapshot(null).packets.length, 0)
  assert.equal(parseUartSnapshot({ status: "bad" }).invalidStatus, true)
})

test("el latido confirma Firebase sin crear bytes ni lecturas UART", () => {
  const heartbeat = { session, sequence: 4, updatedAt: time, message: UART_HEARTBEAT_MESSAGE }
  const parsed = parseUartSnapshot({ status: status({ lastReceivedAt: 0, lastSequence: 0, receivedBytes: 0, publishedBytes: 0 }), heartbeat })
  assert.equal(parsed.heartbeat.sequence, 4)
  assert.equal(parsed.heartbeat.updatedAt, time)
  assert.equal(parsed.status.lastReceivedAt, 0)
  assert.equal(parsed.status.receivedBytes, 0)
  assert.equal(parsed.status.publishedBytes, 0)
  assert.deepEqual(buildUartLines(parsed.packets), [])
  assert.equal(parseUartSnapshot({ status: status(), heartbeat: { ...heartbeat, session: "ffffffffffffffff" } }).heartbeat, null)
  assert.equal(parseUartSnapshot({ status: status() }).heartbeat, null)
})
test("un latido incompleto o corrupto no confirma comunicacion", () => {
  const heartbeat = { session, sequence: 1, updatedAt: time, message: UART_HEARTBEAT_MESSAGE }
  for (const changes of [{ session: "bad" }, { sequence: 0 }, { sequence: 2 ** 32 }, { updatedAt: 0 }, { message: "conectado a WiFi" }])
    assert.equal(parseUartHeartbeat({ ...heartbeat, ...changes }), null)
  assert.equal(parseUartSnapshot({ heartbeat: { ...heartbeat, updatedAt: 0 } }).invalidHeartbeat, true)
})
