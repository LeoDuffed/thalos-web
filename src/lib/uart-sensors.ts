import { emptyVlDistances, parseVlDistance } from "./vl-distances.ts"
import type { VlDistances } from "./vl-distances.ts"
import { completeUartLines } from "./uart.ts"
import { parseRobotMotion } from "./robot-motion.ts"
import type { RobotMotionReading } from "./robot-motion.ts"
import type { UartLine, UartSnapshot } from "./uart.ts"
import type { RadarReading, RadarTarget } from "./telemetry.ts"

export const UART_RADAR_TARGETS = 6
export type MotorState = { rpm: number; output: number; integral: number }
export type MotorReading = { updatedAt: number; a: MotorState; b: MotorState }
export type UartSensors = {
  radar: RadarReading | null; lastDetection: RadarReading | null; motors: MotorReading | null
  motorIssue: string | null; pcbHeartbeatAt: number | null
  motion: RobotMotionReading | null; motionIssue: string | null
  vlDistances: VlDistances
}

export function radarSourceLabel(source?: 1 | 2 | 3) {
  return source === 1 ? "LD1" : source === 2 ? "LD2" : source === 3 ? "LD1 + LD2" : "Sin origen"
}

function radarReading(line: UartLine, targets: RadarTarget[], issue: string | null = null): RadarReading {
  // La secuencia corresponde al bloque UART en el que empezo la linea.
  return { source: "sensor", updatedAt: line.receivedAt, sequence: Number(line.id.split(":")[1]),
    targets, valid: issue === null, issue }
}

export function parseUartRadar(line: UartLine): RadarReading | null {
  if (line.partial || line.gap) return null
  const text = line.text.trim()
  if (text === "sin blancos") return radarReading(line, [])
  if (text === "radar sin datos") return radarReading(line, [], "La PCB reporta radar sin datos.")
  if (!/^T\d/.test(text)) return null
  const invalid = () => radarReading(line, [], "La trama UART del radar está incompleta o contiene valores inválidos.")
  const parts = text.split(/\s*\|\s*/)
  if (parts.length > UART_RADAR_TARGETS) return invalid()
  const targets: RadarTarget[] = []
  for (const part of parts) {
    const match = /^T([1-6]) x=([+-]?\d{1,6}) y=([+-]?\d{1,6}) v=([+-]?\d{1,6}) src=([123])$/.exec(part)
    if (!match) return invalid()
    const [slot, xMm, yMm, speedCms, source] = match.slice(1).map(Number)
    if (slot !== targets.length + 1 || [xMm, yMm, speedCms].some(value => value < -32768 || value > 32767)) return invalid()
    targets.push({ slot, xMm, yMm, speedCms, resolutionMm: null, radarSource: source as 1 | 2 | 3,
      distanceM: Math.hypot(xMm, yMm) / 1000, angleDeg: Math.atan2(xMm, yMm) * 180 / Math.PI })
  }
  return radarReading(line, targets)
}

function parseMotors(text: string, updatedAt: number): MotorReading | null {
  const number = "([+-]?\\d{1,8}(?:\\.\\d{1,6})?)"
  const match = new RegExp("^A: rpm=" + number + " u=" + number + " I=" + number +
    " \\| B: rpm=" + number + " u=" + number + " I=" + number + "$", "u").exec(text)
  if (!match) return null
  const [ar, au, ai, br, bu, bi] = match.slice(1).map(Number)
  return { updatedAt, a: { rpm: ar, output: au, integral: ai }, b: { rpm: br, output: bu, integral: bi } }
}

export function parseUartSensors(snapshot: UartSnapshot): UartSensors {
  const result: UartSensors = { radar: null, lastDetection: null, motors: null, motorIssue: null, pcbHeartbeatAt: null, motion: null, motionIssue: null, vlDistances: emptyVlDistances() }
  for (const line of completeUartLines(snapshot.packets)) {
    const text = line.text.trim()
    const vl = parseVlDistance(line)
    if (vl) result.vlDistances[vl.sensor] = vl.reading
    const radar = parseUartRadar(line)
    if (radar) {
      result.radar = radar
      if (radar.valid && radar.targets.length > 0) result.lastDetection = radar
    }
    if (text.startsWith("Motores:")) {
      result.motion = parseRobotMotion(line)
      result.motionIssue = result.motion ? null : "La trama UART de control de movimiento es inválida."
    }
    if (text === "Heartbeat!!") result.pcbHeartbeatAt = line.receivedAt
    if (text.startsWith("A:")) {
      result.motors = parseMotors(text, line.receivedAt)
      result.motorIssue = result.motors ? null : "La trama UART de los motores está incompleta o contiene valores inválidos."
    }
  }
  return result
}
