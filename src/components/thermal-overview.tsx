import { useEffect, useState } from "react"
import { RefreshCw } from "lucide-react"
import { useThermalTelemetry } from "@/hooks/use-thermal-telemetry"
import { ageLabel } from "@/lib/telemetry"
import { automaticRange, displayPixelIndex, getThermalReadingState, thermalColor, thermalGradient, thermalStats } from "@/lib/thermal"

export function ThermalOverview() {
  const live = useThermalTelemetry(true)
  const [clock, setClock] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now()), 1_000)
    return () => window.clearInterval(timer)
  }, [])

  const now = clock + live.serverOffset
  const reading = live.reading
  const freshness = getThermalReadingState(reading, live.status.lastSeenAt, now, live.connected)
  const current = freshness.current && !live.issue && !live.error
  const range = reading ? automaticRange(thermalStats(reading.pixels)) : null
  const label = live.error ? "Sin conexión" : !live.loaded ? "Conectando"
    : current ? "En vivo" : reading ? "Lectura anterior" : "Sin datos"

  return <section className="overflow-hidden rounded-2xl border border-black/10 bg-[#121212] text-white" aria-labelledby="thermal-overview-title">
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 px-5 py-5 sm:px-6">
      <div>
        <h2 id="thermal-overview-title" className="text-base font-medium">Matriz térmica</h2>
        <p className="mt-1 text-xs text-white/45">AMG8831  8 × 8</p>
      </div>
    </div>

    <div className="px-5 py-7 sm:px-8 sm:py-9">
      <div className="mx-auto max-w-md">
        <div className="relative">
          <div role="img" aria-label={reading ? "Mapa de 64 temperaturas. Los colores corresponden a la escala inferior, de frío a caliente." : "Matriz térmica sin lecturas disponibles."}
            className="grid aspect-square grid-cols-8 gap-0.5 overflow-hidden rounded-xl bg-[#121212]">
            {Array.from({ length: 64 }, (_, index) => {
              const pixel = displayPixelIndex(Math.floor(index / 8), index % 8, 0, false)
              const temperature = reading?.pixels[pixel]
              return <div key={index} aria-hidden="true"
                style={{ backgroundColor: temperature !== undefined && range ? thermalColor(temperature, range).background : "#202020" }} />
            })}
          </div>
          {!reading && <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <p className="rounded-lg bg-[#121212]/95 px-5 py-3 text-sm text-white/60">Esperando matriz</p>
          </div>}
        </div>

        <div className="mt-6" aria-label="Escala de temperatura de frío a caliente">
          <div className="h-2 rounded-full" style={{ background: thermalGradient }} aria-hidden="true" />
          <div className="mt-3 flex items-start justify-between gap-4 text-xs">
            <div><p className="text-white/50">Frío</p><p className="mt-1 font-mono text-white/80">{range ? `${range.min.toFixed(1)} °C` : "—"}</p></div>
            <p className="pt-0.5 text-[10px] text-white/35">Escala automática</p>
            <div className="text-right"><p className="text-white/50">Caliente</p><p className="mt-1 font-mono text-white/80">{range ? `${range.max.toFixed(1)} °C` : "—"}</p></div>
          </div>
        </div>

        {live.error ? <div role="alert" className="mt-6 flex items-start justify-between gap-3 border-t border-white/10 pt-4 text-xs text-amber-100">
          <p className="leading-relaxed">{live.error}</p>
          <button type="button" onClick={live.retry} className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-md border border-white/20 px-2.5 text-white/75 hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white">
            <RefreshCw className="size-3" aria-hidden="true" />Reintentar
          </button>
        </div> : reading && <p className="mt-5 text-center text-[11px] text-white/40">
          {current ? "Actualizada" : "Última lectura disponible"} · {ageLabel(reading.updatedAt, now)}
        </p>}
      </div>
    </div>
  </section>
}
