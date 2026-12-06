import { ESP_TIMEOUT_MS, isRecent } from "./telemetry.ts"
import type { DeviceStatus } from "./telemetry.ts"
import type { UartLine } from "./uart.ts"

export const VL_SENSORS = [
  { id: "left", label: "VL izquierdo", uartName: "Izquierdo", stopCm: 5 },
  { id: "center", label: "VL centro", uartName: "Centro", stopCm: 10 },
  { id: "right", label: "VL derecho", uartName: "Derecho", stopCm: 5 },
] as const
export type VlSensorId = typeof VL_SENSORS[number]["id"]
export type VlDistanceReading = { distanceMm: number | null; updatedAt: number }
export type VlDistances = Record<VlSensorId, VlDistanceReading | null>

export function emptyVlDistances(): VlDistances {
  return { left: null, center: null, right: null }
}

export function parseVlDistance(line: UartLine): { sensor: VlSensorId; reading: VlDistanceReading } | null {
  if (line.partial || line.gap) return null
  const text = line.text.trim()
  const header = /^VL (Centro|Izquierdo|Derecho):/.exec(text)
  if (!header) return null
  const sensor = VL_SENSORS.find(item => item.uartName === header[1])!.id
  const match = /^VL (?:Centro|Izquierdo|Derecho): (\d{1,5}) mm \| edad=(\d{1,10}) ms$/.exec(text)
  if (match) {
    const distanceMm = Number(match[1])
    const age = Number(match[2])
    const updatedAt = line.receivedAt - age
    // 0xffff es el valor sin lectura del driver. La PCB considera caducada
    // una muestra de mas de 500 ms antes de enviarla por UART.
    if (distanceMm < 65_535 && age <= 500 && updatedAt > 0)
      return { sensor, reading: { distanceMm, updatedAt } }
  }
  // Un diagnostico de error invalida solo este sensor, incluso si hay una
  // distancia valida anterior todavia dentro del historial circular.
  return { sensor, reading: { distanceMm: null, updatedAt: line.receivedAt } }
}

export function retainVlDistances(previous: VlDistances, incoming: VlDistances, sameSession: boolean): VlDistances {
  return {
    left: incoming.left ?? (sameSession ? previous.left : null),
    center: incoming.center ?? (sameSession ? previous.center : null),
    right: incoming.right ?? (sameSession ? previous.right : null),
  }
}

export function vlDistanceCm(reading: VlDistanceReading | null, status: DeviceStatus, now: number, connected: boolean): number | null {
  if (!connected || !isRecent(status.lastSeenAt, now, ESP_TIMEOUT_MS) ||
      !reading || reading.distanceMm === null || !isRecent(reading.updatedAt, now)) return null
  return reading.distanceMm / 10
}
