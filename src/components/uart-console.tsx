import { useEffect, useMemo, useRef, useState } from "react"
import { Eraser, Pause, Play, Terminal } from "lucide-react"
import { useUartTelemetry } from "@/hooks/use-uart-telemetry"
import { ageLabel, ESP_TIMEOUT_MS, formatTime, isRecent, SENSOR_TIMEOUT_MS } from "@/lib/telemetry"
import { buildUartLines, UART_HEARTBEAT_TIMEOUT_MS } from "@/lib/uart"
import type { UartSnapshot } from "@/lib/uart"

const buttonClass = "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-white/20 px-3 py-2 text-sm font-medium transition-colors hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white disabled:opacity-40"

export function UartConsole() {
  const live = useUartTelemetry()
  return <UartConsoleView live={live} />
}

export function UartConsoleView({ live }: { live: ReturnType<typeof useUartTelemetry> }) {
  const [now, setNow] = useState(() => Date.now())
  const [frozen, setFrozen] = useState<UartSnapshot | null>(null)
  const [cleared, setCleared] = useState<{ session: string; sequence: number } | null>(null)
  const viewport = useRef<HTMLDivElement>(null)
  const following = useRef(true)
  const displayed = frozen ?? live.snapshot
  const paused = frozen !== null
  const lines = useMemo(() => buildUartLines(displayed.packets.filter(packet =>
    !cleared || packet.session !== cleared.session || packet.sequence > cleared.sequence)), [displayed, cleared])
  const status = live.snapshot.status
  const heartbeat = live.snapshot.heartbeat
  const adjustedNow = now + live.serverOffset
  const heartbeatOnline = live.connected && !!heartbeat && isRecent(heartbeat.updatedAt, adjustedNow, UART_HEARTBEAT_TIMEOUT_MS)
  const online = live.connected && !!status && isRecent(status.updatedAt, adjustedNow,
    heartbeat ? UART_HEARTBEAT_TIMEOUT_MS : ESP_TIMEOUT_MS)
  const receiving = online && isRecent(status!.lastReceivedAt, adjustedNow, SENSOR_TIMEOUT_MS)
  const label = live.error ? "Error de lectura" : !live.loaded ? "Conectando" : !live.connected ? "Sin conexión"
    : !status ? "Esperando ESP32" : !online ? "ESP32 sin reporte" : receiving ? "Recibiendo UART" : "Esperando UART"
  const lastLine = lines.at(-1)
  const scrollKey = (lastLine?.id ?? "") + ":" + (lastLine?.text.length ?? 0) + ":" + paused
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  useEffect(() => {
    if (!paused && following.current && viewport.current)
      viewport.current.scrollTop = viewport.current.scrollHeight
  }, [scrollKey, paused])

  function clearView() {
    const packets = displayed.packets
    if (displayed.status) setCleared({ session: displayed.status.session, sequence: packets.at(-1)?.sequence ?? 0 })
  }
  function togglePause() {
    following.current = true
    setFrozen(paused ? null : live.snapshot)
  }

  return <section className="overflow-hidden rounded-2xl border border-black/10 bg-[#111111] text-white" aria-labelledby="uart-console-title">
    <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/10 p-5 sm:p-6">
      <div>
        <h2 id="uart-console-title" className="flex items-center gap-2 text-xl font-medium tracking-tight"><Terminal className="size-5 text-white/60" aria-hidden="true" />Mensajes UART</h2>
        <p className="mt-2 text-sm text-white/60">Todo lo recibido por la ESP32-C6 desde la PCB · {live.deviceId}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span role="status" className={"rounded-md px-3 py-2 text-sm " + (receiving && !live.error ? "bg-emerald-400/15 text-emerald-200" : "bg-white/10 text-white/70")}>{label}</span>
        <button type="button" className={buttonClass} aria-pressed={paused} onClick={togglePause}>{paused ? <Play className="size-4" aria-hidden="true" /> : <Pause className="size-4" aria-hidden="true" />}{paused ? "Continuar" : "Pausar vista"}</button>
        <button type="button" className={buttonClass} onClick={clearView} disabled={!lines.length}><Eraser className="size-4" aria-hidden="true" />Limpiar vista</button>
      </div>
    </div>
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 bg-white/5 px-5 py-4 sm:px-6">
      <div className="min-w-0">
        <h3 className="text-sm font-medium text-white/70">Conexión ESP → Firebase</h3>
        <p role="status" className={"mt-1 text-sm " + (heartbeatOnline && !live.error ? "text-emerald-200" : "text-white/60")}>
          {heartbeat ? <>{heartbeat.message} · latido #{heartbeat.sequence}</> : "Aún sin confirmación. La ESP enviará un mensaje al conectar y cada 10 segundos."}
        </p>
      </div>
      {heartbeat && <div className="text-sm text-white/55">
        <p>{heartbeatOnline && !live.error ? "Comunicación confirmada" : "Sin latido reciente"}</p>
        <p><time dateTime={new Date(heartbeat.updatedAt).toISOString()}>{formatTime(heartbeat.updatedAt)}</time> · {ageLabel(heartbeat.updatedAt, adjustedNow)}</p>
      </div>}
    </div>
    {live.error && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 bg-red-400/10 px-5 py-3 text-sm text-red-200">
      <p>{live.error}</p><button type="button" className={buttonClass} onClick={live.retry}>Reintentar</button>
    </div>}
    {!!status && (status.droppedBytes > 0 || status.uartErrors > 0) && <p role="status" className="border-b border-white/10 bg-amber-300/10 px-5 py-3 text-sm text-amber-100">
      La ESP reporta {status.droppedBytes.toLocaleString("es-MX")} bytes descartados por cola llena y {status.uartErrors.toLocaleString("es-MX")} errores UART en esta sesión.
    </p>}
    {paused && <p role="status" className="border-b border-white/10 bg-white/5 px-5 py-3 text-sm text-white/75">Vista pausada. La ESP continúa enviando; al continuar se muestra el historial disponible.</p>}
    <div ref={viewport} tabIndex={0} role="log" aria-label="Consola de mensajes UART" aria-live={paused ? "off" : "polite"}
      onScroll={event => { const node = event.currentTarget; following.current = node.scrollHeight - node.scrollTop - node.clientHeight < 40 }}
      className="h-80 overflow-auto px-5 py-4 font-mono text-sm leading-6 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-white sm:h-96 sm:px-6">
      {!lines.length ? <div className="flex h-full items-center justify-center text-center font-sans text-base text-white/50">
        {cleared && displayed.packets.length ? "Vista limpia. Los nuevos mensajes aparecerán aquí."
          : "Esperando mensajes de la PCB. La consola se llenará cuando la ESP envíe datos."}
      </div> : lines.map(line => <div key={line.id} className={"grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-4 " + (line.gap ? "text-amber-200" : "text-white/90")}>
        <time className="select-none whitespace-nowrap text-white/40" dateTime={new Date(line.receivedAt).toISOString()}>{formatTime(line.receivedAt)}</time>
        <pre className="min-h-6 min-w-0 whitespace-pre-wrap break-all font-inherit">{line.text}</pre>
      </div>)}
    </div>
    <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2 border-t border-white/10 px-5 py-4 text-sm text-white/55 sm:px-6">
      <p>{status ? <>{status.receivedBytes.toLocaleString("es-MX")} bytes recibidos · {status.publishedBytes.toLocaleString("es-MX")} enviados · {status.queueDepth} bloques pendientes</> : "GPIO17 · 115200 baudios"}</p>
      <p>{status?.lastReceivedAt ? ageLabel(status.lastReceivedAt, adjustedNow) : "Sin mensajes recibidos"}</p>
      <p className="basis-full">Hasta 200 líneas del historial disponible. Limpiar y pausar solo afectan esta vista.</p>
    </div>
  </section>
}
