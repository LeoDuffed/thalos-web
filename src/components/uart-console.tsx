import { useLayoutEffect, useMemo, useRef, useState } from "react"
import { Eraser, Pause, Play, Terminal } from "lucide-react"
import { useUartTelemetry } from "@/hooks/use-uart-telemetry"
import { formatTime } from "@/lib/telemetry"
import { buildUartLines } from "@/lib/uart"
import type { UartSnapshot } from "@/lib/uart"

const buttonClass = "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-white/20 px-3 py-2 text-sm font-medium transition-colors hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white disabled:opacity-40"

export function UartConsole() {
  const live = useUartTelemetry()
  return <UartConsoleView live={live} />
}

export function UartConsoleView({ live }: { live: ReturnType<typeof useUartTelemetry> }) {
  const [frozen, setFrozen] = useState<UartSnapshot | null>(null)
  const [cleared, setCleared] = useState<{ session: string; sequence: number } | null>(null)
  const viewport = useRef<HTMLDivElement>(null)
  const displayed = frozen ?? live.snapshot
  const paused = frozen !== null
  const lines = useMemo(() => buildUartLines(displayed.packets.filter(packet =>
    !cleared || packet.session !== cleared.session || packet.sequence > cleared.sequence)), [displayed, cleared])
  const status = live.snapshot.status
  useLayoutEffect(() => {
    if (!paused && viewport.current)
      viewport.current.scrollTop = viewport.current.scrollHeight
  }, [lines, paused])

  function clearView() {
    const packets = displayed.packets
    if (displayed.status) setCleared({ session: displayed.status.session, sequence: packets.at(-1)?.sequence ?? 0 })
  }
  function togglePause() {
    setFrozen(paused ? null : live.snapshot)
  }

  return <section className="flex h-[90dvh] flex-col overflow-hidden rounded-2xl border border-black/10 bg-[#111111] text-white" aria-labelledby="uart-console-title">
    <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 p-5 sm:p-6">
      <div>
        <h2 id="uart-console-title" className="flex items-center gap-2 text-xl font-medium tracking-tight"><Terminal className="size-5 text-white/60" aria-hidden="true" />Terminal UART</h2>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={buttonClass} aria-pressed={paused} onClick={togglePause}>{paused ? <Play className="size-4" aria-hidden="true" /> : <Pause className="size-4" aria-hidden="true" />}{paused ? "Continuar" : "Pausar vista"}</button>
        <button type="button" className={buttonClass} onClick={clearView} disabled={!lines.length}><Eraser className="size-4" aria-hidden="true" />Limpiar vista</button>
      </div>
    </div>
    {live.error && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 bg-red-400/10 px-5 py-3 text-sm text-red-200">
      <p>{live.error}</p><button type="button" className={buttonClass} onClick={live.retry}>Reintentar</button>
    </div>}
    {!!status && (status.droppedBytes > 0 || status.uartErrors > 0) && <p role="status" className="border-b border-white/10 bg-amber-300/10 px-5 py-3 text-sm text-amber-100">
      La ESP reporta {status.droppedBytes.toLocaleString("es-MX")} bytes descartados por cola llena y {status.uartErrors.toLocaleString("es-MX")} errores UART en esta sesión.
    </p>}
    {paused && <p role="status" className="border-b border-white/10 bg-white/5 px-5 py-3 text-sm text-white/75">Vista pausada. La ESP continúa enviando; al continuar se muestra el historial disponible.</p>}
    <div ref={viewport} tabIndex={0} role="log" aria-label="Consola de mensajes UART" aria-live={paused ? "off" : "polite"}
      className="min-h-0 flex-1 overflow-auto px-5 py-4 font-mono text-sm leading-6 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-white sm:px-6">
      {!lines.length ? <div className="flex h-full items-center justify-center text-center font-sans text-base text-white/50">
        {cleared && displayed.packets.length ? "Vista limpia. Los nuevos mensajes aparecerán aquí."
          : "Esperando mensajes de la PCB. La consola se llenará cuando la ESP envíe datos."}
      </div> : lines.map(line => <div key={line.id} className={"grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-4 " + (line.gap ? "text-amber-200" : "text-white/90")}>
        <time className="select-none whitespace-nowrap text-white/40" dateTime={new Date(line.receivedAt).toISOString()}>{formatTime(line.receivedAt)}</time>
        <pre className="min-h-6 min-w-0 whitespace-pre-wrap break-all font-inherit">{line.text}</pre>
      </div>)}
    </div>
  </section>
}
