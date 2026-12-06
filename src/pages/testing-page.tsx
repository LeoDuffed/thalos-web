import { useEffect, useRef, useState } from "react"
import type { ChangeEvent, KeyboardEvent } from "react"
import { Check, Eraser, FlaskConical, Thermometer, Upload } from "lucide-react"
import { automaticRange, displayPixelIndex, parseThermalInput, readManualRange, thermalColor, thermalGradient, thermalStats } from "@/lib/thermal"
import type { TemperatureUnit } from "@/lib/thermal"
import { getThermalReadingState } from "@/lib/thermal"
import { ageLabel, formatTime } from "@/lib/telemetry"
import { useThermalTelemetry } from "@/hooks/use-thermal-telemetry"
import { UartConsole } from "@/components/uart-console"

const inputClass = "w-full rounded-lg border border-black/15 bg-white px-3 py-2.5 text-sm outline-none focus-visible:border-black focus-visible:ring-1 focus-visible:ring-black"
const buttonClass = "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-black/15 bg-white px-3 py-2 text-sm font-medium transition-colors hover:bg-neutral-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black disabled:cursor-not-allowed disabled:opacity-40"

type LoadedFrame = { pixels: number[]; loadedAt: number; name: string }

export function TestingPage() {
  const [manualFrame, setManualFrame] = useState<LoadedFrame | null>(null)
  const [source, setSource] = useState<"live" | "manual">("live")
  const [now, setNow] = useState(() => Date.now())
  const live = useThermalTelemetry(source === "live")
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1_000)
    return () => window.clearInterval(timer)
  }, [])
  const liveState = getThermalReadingState(live.reading, live.status.lastSeenAt, now + live.serverOffset, live.connected)
  const liveCurrent = liveState.current && !live.issue
  const frame: LoadedFrame | null = source === "manual" ? manualFrame : live.reading ? { pixels: live.reading.pixels, loadedAt: live.reading.updatedAt, name: `Cuadro #${live.reading.sequence}` } : null
  const liveLabel = live.error ? "Error de lectura" : !live.loaded ? "Conectando" : !live.connected ? "Sin conexión" : live.issue ? "AMG sin lectura válida" : !live.reading ? "Esperando matriz" : !liveState.espOnline ? "ESP32 sin reporte" : !liveState.fresh ? "Lectura caducada" : "En vivo"
  const [text, setText] = useState("")
  const [unit, setUnit] = useState<TemperatureUnit>("celsius")
  const [error, setError] = useState<string | null>(null)
  const automatic = true
  const minimum = "20"
  const maximum = "40"
  const valuesVisible = true
  const turns = 0
  const mirrored = false
  const [selected, setSelected] = useState(0)
  const [fileName, setFileName] = useState<string | null>(null)
  const pixelButtons = useRef<(HTMLButtonElement | null)[]>([])
  const fileInput = useRef<HTMLInputElement>(null)
  const fileRequest = useRef(0)
  const stats = frame ? thermalStats(frame.pixels) : null
  const range = automatic && stats ? automaticRange(stats) : readManualRange(minimum, maximum)
  const displayIndices = Array.from({ length: 64 }, (_, index) => displayPixelIndex(Math.floor(index / 8), index % 8, turns, mirrored))

  function loadReading() {
    try {
      const pixels = parseThermalInput(text, unit)
      setManualFrame({ pixels, loadedAt: Date.now(), name: fileName ?? "Texto de consola / JSON" })
      setSelected(0)
      setError(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No se pudo interpretar la lectura.")
    }
  }

  async function readFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    const request = ++fileRequest.current
    event.target.value = ""
    if (!file) return
    if (file.size > 16_000) { setError("El archivo es demasiado grande. Usa solo un cuadro de 64 temperaturas."); return }
    try {
      const content = await file.text()
      if (request !== fileRequest.current) return
      setText(content)
      setFileName(file.name)
      setError(null)
    } catch { if (request === fileRequest.current) setError("No se pudo abrir el archivo. Intenta pegar el bloque de temperaturas.") }
  }

  function clearReading() {
    fileRequest.current++
    setManualFrame(null)
    setText("")
    setFileName(null)
    setSelected(0)
    setError(null)
  }

  // las flechas recorren la cuadrícula sin obligar a usar Tab 64 veces
  function movePixel(event: KeyboardEvent<HTMLButtonElement>, displayIndex: number) {
    const row = Math.floor(displayIndex / 8)
    const col = displayIndex % 8
    const next = event.key === "ArrowRight" ? row * 8 + Math.min(7, col + 1)
      : event.key === "ArrowLeft" ? row * 8 + Math.max(0, col - 1)
      : event.key === "ArrowDown" ? Math.min(7, row + 1) * 8 + col
      : event.key === "ArrowUp" ? Math.max(0, row - 1) * 8 + col : null
    if (next === null) return
    event.preventDefault()
    setSelected(displayIndices[next])
    pixelButtons.current[next]?.focus()
  }

  return <div className="min-h-screen bg-[#f6f6f6] pb-12">
    <section className="border-b border-black/10 bg-white">
      <div className="mx-auto max-w-7xl px-5 py-9 lg:px-8 lg:py-11">
        <div className="flex flex-wrap items-center justify-between gap-4">
        </div>
        <h1 className="mt-4 text-4xl font-medium tracking-[-0.05em] sm:text-5xl">Testing</h1>
      </div>
    </section>

    <div className="mx-auto max-w-7xl space-y-5 px-5 pt-6 lg:px-8">
      <UartConsole />

      {source === "manual" && <section className="overflow-hidden rounded-2xl border border-black/10 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-black/10 p-5 sm:p-6">
          <button type="button" className={buttonClass} onClick={clearReading} disabled={!frame && !text}><Eraser className="size-4" aria-hidden="true" />Limpiar</button>
        </div>
        <div className="grid gap-5 p-5 sm:p-6 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
          <div>
            <label htmlFor="thermal-input" className="text-sm font-medium">Temperaturas recibidas</label>
            <textarea id="thermal-input" value={text} maxLength={16_000} spellCheck={false} onChange={event => { fileRequest.current++; setText(event.target.value); setFileName(null) }} placeholder="Pega aquí un único bloque de temperaturas de la consola o una matriz JSON de 8 × 8." className={`${inputClass} mt-2 min-h-52 resize-y font-mono text-sm leading-relaxed`} />
            {error && <p role="alert" className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}{frame ? " Se conserva la lectura cargada anteriormente." : ""}</p>}
          </div>
          <div className="space-y-4">
            <label className="block text-sm font-medium">Unidad de los datos<select value={unit} onChange={event => setUnit(event.target.value as TemperatureUnit)} className={`${inputClass} mt-2`}><option value="celsius">Grados Celsius · salida de consola</option><option value="centicelsius">Centésimas de °C · enteros del driver</option></select></label>
            <p className="text-sm leading-relaxed text-neutral-500">El driver trabaja con centésimas, pero la consola propuesta ya imprime grados Celsius. Elige la unidad del bloque que vas a cargar.</p>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={loadReading} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-black px-4 py-2 text-sm font-medium text-white hover:bg-neutral-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black"><Check className="size-4" aria-hidden="true" />Visualizar lectura</button>
              <input ref={fileInput} type="file" accept=".json,.txt,.csv,text/plain,application/json,text/csv" onChange={readFile} className="hidden" aria-label="Seleccionar archivo de temperaturas" />
              <button type="button" className={buttonClass} onClick={() => fileInput.current?.click()}><Upload className="size-4" aria-hidden="true" />Abrir archivo</button>
            </div>
            <div role="status" className="rounded-xl bg-neutral-50 p-4 text-sm leading-relaxed text-neutral-500">{frame ? <><p className="font-medium text-black">Lectura cargada localmente</p><p className="mt-1 break-all">{frame.name}</p><p className="mt-1">Hora de carga: {new Date(frame.loadedAt).toLocaleTimeString("es-MX")}</p><p className="mt-2 text-xs">Esta hora indica la carga en el navegador, no la captura del sensor.</p></> : "No hay datos cargados. La página no genera temperaturas de ejemplo."}</div>
          </div>
        </div>
      </section>}
    </div>
  </div>
}
