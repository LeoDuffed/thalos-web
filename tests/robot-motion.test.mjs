import test from "node:test"
import assert from "node:assert/strict"
import { parseUartSnapshot } from "../src/lib/uart.ts"
import { parseUartSensors } from "../src/lib/uart-sensors.ts"

const now = 1_800_000_000_000
const session = "0123456789abcdef"
function motionLine(reason = "obstaculo_centro", targetA = 0, targetB = 0, rpmA = 0, rpmB = 0) {
  return `Motores: A=${rpmA.toFixed(1)} RPM | B=${rpmB.toFixed(1)} RPM | objetivo A=${targetA.toFixed(1)} B=${targetB.toFixed(1)} | PWM A=0 B=0 | VL=${reason}\r\n`
}
function snapshot(parts, { packetSession = session, activeSession = session, firstSequence = 1, receivedAt = now } = {}) {
  const chunks = []
  for (const part of parts) {
    const bytes = Buffer.from(part)
    for (let offset = 0; offset < bytes.length; offset += 192) {
      const block = bytes.subarray(offset, offset + 192)
      const sequence = firstSequence + chunks.length
      chunks.push({ session: packetSession, sequence, receivedAt, encoding: "base64", data: block.toString("base64"), byteLength: block.length })
    }
  }
  return parseUartSnapshot({ status: { session: activeSession, updatedAt: now, lastReceivedAt: receivedAt,
    lastSequence: chunks.at(-1)?.sequence ?? 0, receivedBytes: 1000, publishedBytes: 1000, droppedBytes: 0, uartErrors: 0, queueDepth: 0 },
    chunks: Object.fromEntries(chunks.map(chunk => [chunk.sequence % 128, chunk])) })
}
function parse(text, options) { return parseUartSensors(snapshot([text], options)) }

test("lee el formato actual del STM con RPM, objetivos con signo y causa VL", () => {
  const parsed = parse(motionLine("libre", -100, 102.5, -98.4, 103.2))
  assert.equal(parsed.motionIssue, null)
  assert.deepEqual(parsed.motion, { updatedAt: now, vlReason: "libre",
    a: { rpm: -98.4, targetRpm: -100, pwm: 0 }, b: { rpm: 103.2, targetRpm: 102.5, pwm: 0 } })
})

test("reconstruye cada corte de la linea de control antes de confirmar la parada", () => {
  const text = motionLine()
  for (let split = 1; split < text.length; split++) {
    const result = parseUartSensors(snapshot([text.slice(0, split), text.slice(split)]))
    assert.equal(result.motion?.vlReason, "obstaculo_centro", `corte ${split}`)
  }
  assert.equal(parse(text.slice(0, -1)).motion, null)
})









test("rechaza motivos desconocidos, NaN, campos ausentes y la ultima trama corrupta", () => {
  for (const text of [motionLine("desconocido"), motionLine().replace("A=0.0 RPM", "A=nan RPM"),
    motionLine().replace(" | PWM A=0 B=0", ""), motionLine().replace("VL=", "LD=")]) {
    const invalid = parse(text)
    assert.equal(invalid.motion, null)
    assert.ok(invalid.motionIssue)
  }
  const latest = parse(motionLine() + "Motores: A=0.0 RPM | VL=obstaculo_centro\n")
  assert.equal(latest.motion, null)
  assert.ok(latest.motionIssue)
})

test("descarta motivos de otra sesion y fragmentos iniciales del anillo", () => {
  assert.equal(parse(motionLine(), { packetSession: "ffffffffffffffff" }).motion, null)
  assert.equal(parse(motionLine(), { firstSequence: 130 }).motion, null)
  assert.equal(parse("cola de un mensaje\n" + motionLine(), { firstSequence: 130 }).motion.vlReason, "obstaculo_centro")
})
