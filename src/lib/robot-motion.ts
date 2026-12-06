import { getReadingState } from "./telemetry.ts"
import { VL_SENSORS, vlDistanceCm } from "./vl-distances.ts"
import type { VlDistances } from "./vl-distances.ts"
import type { DeviceStatus, RadarReading } from "./telemetry.ts"
import type { UartLine } from "./uart.ts"

const vlReasons = ["iniciando", "lectura_invalida", "obstaculo_centro", "obstaculo_izquierdo",
  "obstaculo_derecho", "confirmando_despejado", "lento", "libre"] as const
export type VlControlReason = typeof vlReasons[number]
export type RobotMotionReading = {
  updatedAt: number; vlReason: VlControlReason
  a: { rpm: number; targetRpm: number; pwm: number }
  b: { rpm: number; targetRpm: number; pwm: number }
}

const number = "([+-]?\\d{1,8}(?:\\.\\d{1,6})?)"
const motionPattern = new RegExp("^Motores: A=" + number + " RPM \\| B=" + number +
  " RPM \\| objetivo A=" + number + " B=" + number + " \\| PWM A=" + number + " B=" + number + " \\| VL=([a-z_]+)$")

export function parseRobotMotion(line: UartLine): RobotMotionReading | null {
  if (line.partial || line.gap) return null
  const match = motionPattern.exec(line.text.trim())
  if (!match || !vlReasons.includes(match[7] as VlControlReason)) return null
  const [rpmA, rpmB, targetA, targetB, pwmA, pwmB] = match.slice(1, 7).map(Number)
  return { updatedAt: line.receivedAt, vlReason: match[7] as VlControlReason,
    a: { rpm: rpmA, targetRpm: targetA, pwm: pwmA }, b: { rpm: rpmB, targetRpm: targetB, pwm: pwmB } }
}

// Criterio visual pedido para el dashboard. Usa las lecturas originales,
// sin la retencion visual del radar y sin modificar el control de la PCB.
export function getRobotStopSummary(distances: VlDistances, radar: RadarReading | null,
  status: DeviceStatus, now: number, connected: boolean) {
  const bySensor = Object.fromEntries(VL_SENSORS.map(sensor =>
    [sensor.id, vlDistanceCm(distances[sensor.id], status, now, connected)] as const))
  // Prioridad ante detecciones simultaneas: centro, izquierdo, derecho, LD.
  for (const id of ["center", "left", "right"] as const) {
    const sensor = VL_SENSORS.find(item => item.id === id)!
    const distance = bySensor[id]
    if (distance !== null && distance <= sensor.stopCm) return {
      value: `VL · ${sensor.uartName}`, tone: "warning" as const,
      detail: `Obstáculo a ${distance.toFixed(1)} cm (límite: ${sensor.stopCm} cm).`,
    }
  }
  const radarCurrent = radar?.source === "sensor" && getReadingState(radar, status, now, connected).current
  const nearest = radarCurrent && radar.targets.length ? Math.min(...radar.targets.map(target => target.distanceM)) : null
  if (nearest !== null && nearest <= 2) return { value: "LD", tone: "warning" as const,
    detail: `Objetivo a ${nearest.toFixed(2)} m (límite: 2 m).` }
  const hasReadings = Object.values(bySensor).some(value => value !== null) || radarCurrent
  return hasReadings
    ? { value: "Sin detección", tone: "neutral" as const, detail: "Sin obstáculos dentro de los límites establecidos." }
    : { value: "Sin datos", tone: "neutral" as const, detail: "Esperando lecturas recientes de los sensores." }
}
