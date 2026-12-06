import { completeUartLines } from "./uart.ts"
import type { UartSnapshot } from "./uart.ts"
import { parseThermalReading } from "./thermal.ts"
import type { ThermalReading } from "./thermal.ts"

export type UartThermalState = {
  session: string | null; reading: ThermalReading | null
  issue: string | null; messageAt: number | null
}

export function emptyUartThermal(): UartThermalState {
  return { session: null, reading: null, issue: null, messageAt: null }
}

// El STM envia una linea completa por cuadro, en centesimas de grado.
// La ESP conserva esa linea en bloques UART de hasta 192 bytes; no la interpreta.
export function parseUartThermal(snapshot: UartSnapshot): UartThermalState {
  const result = { ...emptyUartThermal(), session: snapshot.status?.session ?? null }
  if (!result.session) return result
  for (const line of completeUartLines(snapshot.packets)) {
    const text = line.text.trim()
    if (text.startsWith("AMG: sin muestra reciente")) {
      result.messageAt = line.receivedAt
      result.issue = "La PCB reporta que el AMG no tiene una muestra reciente."
      continue
    }
    if (!text.startsWith("AMG8831 ")) continue
    result.messageAt = line.receivedAt
    const match = /^AMG8831 seq=(\d{1,10}) age=(\d{1,10}) ms pixels_cc=(\[.*\])$/.exec(text)
    let reading: ThermalReading | null = null
    if (match && Number(match[2]) <= 4_294_967_295) {
      try {
        const pixels: unknown = JSON.parse(match[3])
        reading = parseThermalReading({
          model: "AMG8831", source: "sensor", unit: "centicelsius", width: 8, height: 8,
          sequence: Number(match[1]), updatedAt: line.receivedAt - Number(match[2]), pixels,
        })
      } catch { /* Una trama truncada no sustituye la ultima matriz completa. */ }
    }
    result.issue = reading ? null : "La trama UART del AMG está incompleta o contiene temperaturas inválidas."
    if (reading) result.reading = reading
  }
  return result
}

// Conserva la ultima matriz completa cuando el anillo avanza o hay una lectura
// fallida. La hora original no cambia; los latidos no rejuvenecen los pixeles.
export function retainUartThermal(previous: UartThermalState, snapshot: UartSnapshot): UartThermalState {
  const next = parseUartThermal(snapshot)
  if (previous.session !== next.session) return next
  return {
    session: next.session,
    reading: next.reading && (!previous.reading || next.reading.updatedAt >= previous.reading.updatedAt)
      ? next.reading : previous.reading,
    issue: next.messageAt !== null && (previous.messageAt === null || next.messageAt >= previous.messageAt)
      ? next.issue : previous.issue,
    messageAt: next.messageAt === null ? previous.messageAt
      : Math.max(next.messageAt, previous.messageAt ?? next.messageAt),
  }
}
