import { useEffect, useState } from "react"
import { onValue, ref } from "firebase/database"
import { authenticateReader } from "@/lib/firebase"
import { parseUartSnapshot } from "@/lib/uart"
import type { UartSnapshot } from "@/lib/uart"

function connectionError(cause: unknown) {
  const code = typeof cause === "object" && cause !== null && "code" in cause ? String(cause.code) : ""
  if (code.startsWith("app/") && cause instanceof Error) return cause.message
  if (/permission.denied/i.test(code)) return "Firebase rechazó la lectura de mensajes UART. Comprueba sus reglas."
  if (code.includes("operation-not-allowed") || code.includes("admin-restricted-operation")) return "Habilita el acceso Anónimo de Firebase Authentication para la web."
  return "No se pudieron leer los mensajes UART. Comprueba la conexión y reintenta."
}

export function useUartTelemetry() {
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState<{
    snapshot: UartSnapshot; connected: boolean; loaded: boolean; error: string | null
    deviceId: string; serverOffset: number
  }>({ snapshot: parseUartSnapshot(null), connected: false, loaded: false,
    error: null, deviceId: "robot-01", serverOffset: 0 })

  useEffect(() => {
    let active = true
    let failed = false
    const unsubscribers: (() => void)[] = []
    function fail(cause: unknown) {
      if (!active) return
      failed = true
      setState(previous => ({ ...previous, loaded: true, connected: false, error: connectionError(cause) }))
    }
    async function subscribe() {
      try {
        const { database, deviceId } = await authenticateReader()
        if (!active) return
        setState(previous => ({ ...previous, deviceId, connected: false, loaded: false, error: null }))
        unsubscribers.push(onValue(ref(database, ".info/connected"), snapshot => {
          if (active && !failed) setState(previous => ({ ...previous, connected: snapshot.val() === true }))
        }, fail))
        unsubscribers.push(onValue(ref(database, ".info/serverTimeOffset"), snapshot => {
          const offset: unknown = snapshot.val()
          if (active && !failed && typeof offset === "number" && Number.isFinite(offset))
            setState(previous => ({ ...previous, serverOffset: offset }))
        }, fail))
        unsubscribers.push(onValue(ref(database, "telemetry/devices/" + deviceId + "/uart"), data => {
          if (!active || failed) return
          const snapshot = parseUartSnapshot(data.val())
          setState(previous => ({ ...previous, snapshot, loaded: true,
            error: snapshot.invalidStatus || snapshot.invalidPackets || snapshot.invalidHeartbeat
              ? "Se recibieron datos de comunicación inválidos; se muestran únicamente los datos verificables." : null }))
        }, fail))
      } catch (cause) { fail(cause) }
    }
    void subscribe()
    return () => { active = false; unsubscribers.forEach(unsubscribe => unsubscribe()) }
  }, [attempt])
  return { ...state, retry: () => setAttempt(previous => previous + 1) }
}
