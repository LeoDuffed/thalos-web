export const UART_CHUNK_BYTES = 192
export const UART_HISTORY_SLOTS = 128
export const UART_VISIBLE_LINES = 200
export const UART_HEARTBEAT_MESSAGE = "ESP32-C6 comunicada con Firebase"
export const UART_HEARTBEAT_TIMEOUT_MS = 25_000

export type UartPacket = {
  session: string; sequence: number; receivedAt: number; bytes: Uint8Array
}
export type UartStatus = {
  session: string; updatedAt: number; lastReceivedAt: number; lastSequence: number
  receivedBytes: number; publishedBytes: number; droppedBytes: number
  uartErrors: number; queueDepth: number
}
export type UartHeartbeat = { session: string; sequence: number; updatedAt: number; message: string }
export type UartSnapshot = {
  status: UartStatus | null; packets: UartPacket[]; heartbeat: UartHeartbeat | null
  invalidPackets: number; invalidStatus: boolean; invalidHeartbeat: boolean
}
export type UartLine = { id: string; text: string; receivedAt: number; gap: boolean; partial: boolean }

function object(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {}
}
function integer(value: unknown, min = 0, max = 4_294_967_295): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max
}
function sessionId(value: unknown): value is string { return typeof value === "string" && /^[a-f0-9]{16}$/.test(value) }

export function parseUartPacket(value: unknown): UartPacket | null {
  const data = object(value)
  if (!sessionId(data.session) || !integer(data.sequence) || !integer(data.receivedAt, 1, 8_640_000_000_000_000) ||
      data.encoding !== "base64" || !integer(data.byteLength, 1, UART_CHUNK_BYTES) ||
      typeof data.data !== "string" || !data.data.length || data.data.length > 256 ||
      !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(data.data)) return null
  try {
    const binary = atob(data.data)
    if (binary.length !== data.byteLength || btoa(binary) !== data.data) return null
    return { session: data.session, sequence: data.sequence, receivedAt: data.receivedAt,
      bytes: Uint8Array.from(binary, char => char.charCodeAt(0)) }
  } catch { return null }
}

export function parseUartStatus(value: unknown): UartStatus | null {
  const data = object(value)
  if (!sessionId(data.session) || !integer(data.updatedAt, 1, 8_640_000_000_000_000) ||
      !integer(data.lastReceivedAt, 0, 8_640_000_000_000_000) ||
      !["lastSequence", "receivedBytes", "publishedBytes", "droppedBytes", "uartErrors"].every(key => integer(data[key])) ||
      !integer(data.queueDepth, 0, 64)) return null
  return {
    session: data.session, updatedAt: data.updatedAt, lastReceivedAt: data.lastReceivedAt,
    lastSequence: data.lastSequence as number, receivedBytes: data.receivedBytes as number,
    publishedBytes: data.publishedBytes as number, droppedBytes: data.droppedBytes as number,
    uartErrors: data.uartErrors as number, queueDepth: data.queueDepth,
  }
}

export function parseUartHeartbeat(value: unknown): UartHeartbeat | null {
  const data = object(value)
  if (!sessionId(data.session) || !integer(data.sequence, 1) ||
      !integer(data.updatedAt, 1, 8_640_000_000_000_000) || data.message !== UART_HEARTBEAT_MESSAGE) return null
  return { session: data.session, sequence: data.sequence, updatedAt: data.updatedAt, message: data.message }
}

export function parseUartSnapshot(value: unknown): UartSnapshot {
  const data = object(value)
  const status = parseUartStatus(data.status)
  const heartbeat = parseUartHeartbeat(data.heartbeat)
  const packets: UartPacket[] = []
  let invalidPackets = 0
  if (data.chunks !== null && typeof data.chunks === "object") {
    for (const [slot, raw] of Object.entries(data.chunks)) {
      if (raw == null) continue // Firebase tambien devuelve slots numericos como arreglos.
      const packet = parseUartPacket(raw)
      if (!/^(0|[1-9][0-9]*)$/.test(slot) || Number(slot) >= UART_HISTORY_SLOTS ||
          !packet || packet.sequence % UART_HISTORY_SLOTS !== Number(slot)) { invalidPackets++; continue }
      if (packet.session === status?.session) packets.push(packet)
    }
  } else if (data.chunks != null) invalidPackets++
  return { status, packets: packets.sort((a, b) => a.sequence - b.sequence), invalidPackets,
    heartbeat: heartbeat?.session === status?.session ? heartbeat : null,
    invalidStatus: data.status != null && status === null,
    invalidHeartbeat: data.heartbeat != null && heartbeat === null }
}

function visibleControls(text: string) {
  return Array.from(text).map(char => {
    const code = char.charCodeAt(0)
    if ((code < 32 && code !== 9 && code !== 13) || code === 127) return "\\x" + code.toString(16).padStart(2, "0")
    return code === 13 ? "␍" : char
  }).join("")
}

// Decodifica en orden: un caracter UTF-8 o CR/LF puede cruzar varios bloques.
export function decodeUartLines(packets: readonly UartPacket[]): UartLine[] {
  const lines: UartLine[] = []
  let decoder = new TextDecoder("utf-8")
  let pending = ""
  let opened = false
  let time = 0
  let firstSequence = 0
  let row = 0
  let previous: UartPacket | null = null
  function finish(packet: UartPacket, partial: boolean) {
    const text = pending.endsWith("\r") && !partial ? pending.slice(0, -1) : pending
    lines.push({ id: packet.session + ":" + firstSequence + ":" + row++, text: visibleControls(text),
      receivedAt: time, gap: false, partial })
    pending = ""; opened = false
  }
  function append(text: string, packet: UartPacket) {
    const parts = text.split("\n")
    for (let i = 0; i < parts.length; i++) {
      if (!opened && (parts[i].length || i < parts.length - 1)) {
        opened = true; time = packet.receivedAt; firstSequence = packet.sequence
      }
      pending += parts[i]
      if (i < parts.length - 1) finish(packet, false)
    }
  }
  for (const packet of [...packets].sort((a, b) => a.sequence - b.sequence)) {
    if (previous && (previous.session !== packet.session || packet.sequence !== previous.sequence + 1)) {
      append(decoder.decode(), previous)
      if (opened) finish(previous, true)
      lines.push({ id: packet.session + ":gap:" + packet.sequence, receivedAt: packet.receivedAt,
        text: previous.session !== packet.session ? "Nueva sesion de la ESP32."
          : "Faltan " + (packet.sequence - previous.sequence - 1) + " bloques UART entre estas lecturas.",
        gap: true, partial: false })
      decoder = new TextDecoder("utf-8")
    }
    append(decoder.decode(packet.bytes, { stream: true }), packet)
    previous = packet
  }
  // No fuerza el cierre del decoder: puede faltar el resto del ultimo caracter.
  if (opened && previous) finish(previous, true)
  return lines
}


// El primer fragmento de un historial circular o tras una perdida puede ser
// la cola de una trama. Solo interpreta lineas cuyo comienzo se conoce.
export function completeUartLines(packets: readonly UartPacket[]): UartLine[] {
  let framed = packets[0]?.sequence === 1
  return decodeUartLines(packets).filter(line => {
    if (line.gap) { framed = false; return false }
    if (!framed) { if (!line.partial) framed = true; return false }
    return !line.partial
  })
}

export function buildUartLines(packets: readonly UartPacket[]): UartLine[] {
  return decodeUartLines(packets).slice(-UART_VISIBLE_LINES)
}
