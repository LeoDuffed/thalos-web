import { useEffect, useId, useRef, useState } from "react"
import type { KeyboardEvent } from "react"
import {
  Clock3,
  LocateFixed,
  Radar,
  RefreshCw,
  Ruler,
  Signal,
  ShieldAlert,
  Target,
  Thermometer,
} from "lucide-react"
import { RadarView } from "@/components/radar-view"
import { ThermalOverview } from "@/components/thermal-overview"
import { targetColors } from "@/lib/radar-colors"
import { useTelemetry } from "@/hooks/use-telemetry"
import { radarSourceLabel, UART_RADAR_TARGETS } from "@/lib/uart-sensors"
import { VL_SENSORS, vlDistanceCm } from "@/lib/vl-distances"
import { getRobotStopSummary } from "@/lib/robot-motion"
import { selectRadarReading } from "@/lib/radar-persistence"
import { ageLabel, formatTime, getReadingState } from "@/lib/telemetry"

const sensorViews = [
  { id: "radar", label: "Radar", icon: Radar },
  { id: "thermal", label: "Matriz térmica", icon: Thermometer },
] as const

function signed(value: number, decimals = 2) {
  return `${value > 0 ? "+" : ""}${value.toFixed(decimals)}`
}

export function DashboardPage() {
  const telemetry = useTelemetry()
  return <DashboardView telemetry={telemetry} />
}

export function DashboardView({ telemetry }: { telemetry: ReturnType<typeof useTelemetry> }) {
  const {
    deviceId,
    status,
    reading: latestReading,
    lastDetection,
    events,
    activity,
    loaded,
    connected,
    error,
    serverOffset,
    retry,
    uart, pcbHeartbeatAt, vlDistances,
  } = telemetry
  const [view, setView] = useState<"radar" | "thermal">("radar")
  const viewId = useId()
  const tabButtons = useRef<(HTMLButtonElement | null)[]>([])
  function navigateTabs(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const next = event.key === "ArrowRight" ? (index + 1) % sensorViews.length
      : event.key === "ArrowLeft" ? (index + sensorViews.length - 1) % sensorViews.length
      : event.key === "Home" ? 0 : event.key === "End" ? sensorViews.length - 1 : null
    if (next === null) return
    event.preventDefault()
    setView(sensorViews[next].id)
    tabButtons.current[next]?.focus()
  }
  const [clock, setClock] = useState(() => Date.now())
  const [selectedSlot, setSelectedSlot] = useState(1)
  useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now()), 200)
    return () => window.clearInterval(timer)
  }, [])

  const now = clock + serverOffset
  const online = connected && loaded && !error
  const { reading } = selectRadarReading(latestReading, lastDetection,
    uart.status?.session ?? null, status, now, online)
  const { current, targets } = getReadingState(
    reading,
    status,
    now,
    online,
  )
  const slots = Array.from({ length: UART_RADAR_TARGETS }, (_, index) => index + 1)
  const tableTargets = reading?.valid ? reading.targets : []
  const selected = targets.find((target) => target.slot === selectedSlot) ?? targets[0] ?? null
  const nearest = targets.length ? Math.min(...targets.map((target) => target.distanceM)) : null
  const simulated = reading?.source === "simulated"
  const stopSummary = getRobotStopSummary(vlDistances, latestReading, status, now, online)
  const summary = [
    {
      icon: Target,
      label: "Objetivos detectados",
      value: current ? String(targets.length).padStart(2, "0") : "—",
      unit: current ? "/ 6" : "",
      detail: current ? simulated ? "Lectura de prueba" : "Vista estabilizada · margen de 1,5 s" : "Esperando una lectura vigente",
    },
    {
      icon: LocateFixed,
      label: "Objetivo más cercano",
      value: current && nearest !== null ? nearest.toFixed(2) : "—",
      unit: current && nearest !== null ? "m" : "",
      detail: "Distancia calculada con X e Y",
    },
    {
      icon: Clock3,
      label: "Última lectura",
      value: reading?.updatedAt ? formatTime(reading.updatedAt) : "—",
      unit: "",
      detail: ageLabel(reading?.updatedAt ?? null, now),
    },
  ]
  const timeline = [...events, ...activity]
    .sort((a, b) => b.timestamp - a.timestamp)
    .slice(0, 10)

  return (
    <div className="min-h-screen bg-[#f6f6f6] pb-10">
      <section className="border-b border-black/10 bg-white">
        <div className="mx-auto flex max-w-360 flex-col justify-between gap-5 px-5 pt-8 sm:flex-row sm:items-end lg:px-8 lg:pt-10">
          <h1 className="mt-4 text-3xl font-medium tracking-[-0.045em] sm:pb-7 sm:text-4xl">
            Centro de control
          </h1>
          <div role="tablist" aria-label="Vista del Centro de control" className="-mb-px flex max-w-full gap-1 self-end rounded-t-2xl border border-b-0 border-black/10 bg-neutral-100 p-1 pb-0">
            {sensorViews.map(({ id, label, icon: Icon }, index) => <button
              key={id} ref={element => { tabButtons.current[index] = element }} type="button" role="tab"
              id={`${viewId}-${id}-tab`} aria-controls={`${viewId}-${id}-panel`}
              aria-selected={view === id} tabIndex={view === id ? 0 : -1}
              onClick={() => setView(id)} onKeyDown={event => navigateTabs(event, index)}
              className={`relative inline-flex min-h-12 items-center gap-2 rounded-t-xl px-4 py-3 text-sm transition-colors focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-offset-[-3px] focus-visible:outline-black sm:px-5 ${view === id ? "bg-white font-medium text-black shadow-[0_-1px_4px_#00000005]" : "text-neutral-500 hover:bg-white/60 hover:text-neutral-800"}`}>
              <Icon className="size-4 shrink-0" aria-hidden="true" />{label}
            </button>)}
          </div>
        </div>
      </section>

      <div role="tabpanel" id={`${viewId}-radar-panel`} aria-labelledby={`${viewId}-radar-tab`} hidden={view !== "radar"} className="mx-auto max-w-360 space-y-5 px-5 pt-6 lg:px-8">
        <section
          className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"
          aria-label="Resumen del radar"
        >
          {summary.map(({ icon: Icon, label, value, unit, detail }) => (
            <article
              key={label}
              className="rounded-2xl border border-black/10 bg-white p-5"
            >
              <div className="flex items-center justify-between gap-3 text-neutral-500">
                <p className="text-xs">{label}</p>
                <Icon className="size-4 shrink-0" aria-hidden="true" />
              </div>
              <p className="mt-5 font-mono text-3xl font-medium tracking-[-0.06em] tabular-nums">
                {value}
                <span className="ml-2 text-sm font-normal tracking-normal text-neutral-400">
                  {unit}
                </span>
              </p>
              <p className="mt-2 text-[11px] text-neutral-400">{detail}</p>
            </article>
          ))}
          <article aria-label="Motivo de parada" className="rounded-2xl border border-black/10 bg-white p-5">
            <div className="flex items-center justify-between gap-3 text-neutral-500">
              <p className="text-xs">Motivo de parada</p>
              <ShieldAlert className="size-4 shrink-0" aria-hidden="true" />
            </div>
            <p role="status" className={`mt-5 text-xl font-medium tracking-tight ${stopSummary.tone === "warning" ? "text-amber-700" : "text-neutral-600"}`}>
              {stopSummary.value}
            </p>
            <p className="mt-2 text-[11px] leading-relaxed text-neutral-500">{stopSummary.detail}</p>
            <p className="mt-2 text-[10px] text-neutral-400">Según las distancias recibidas</p>
          </article>
        </section>

        <section aria-label="Distancias de los sensores VL" className="grid gap-3 sm:grid-cols-3">
          {VL_SENSORS.map(sensor => {
            const distance = vlDistanceCm(vlDistances[sensor.id], status, now, online)
            return <article key={sensor.id} aria-label={sensor.label} className="rounded-2xl border border-black/10 bg-white p-5">
              <div className="flex items-center justify-between gap-3 text-neutral-500">
                <h2 className="text-xs font-normal">{sensor.label}</h2>
                <Ruler className="size-4 shrink-0" aria-hidden="true" />
              </div>
              <p className="mt-4 font-mono text-3xl font-medium tracking-tight tabular-nums">
                {distance === null ? <span className="font-sans text-lg font-normal tracking-normal text-neutral-400">sin deteccion</span>
                  : <>{distance.toFixed(1)}<span className="ml-2 text-sm font-normal text-neutral-400">cm</span></>}
              </p>
            </article>
          })}
        </section>

        <div className="grid items-stretch gap-5 lg:grid-cols-[1.65fr_1fr]">
          <RadarView
            targets={targets}
            selectedSlot={selected?.slot ?? null}
            current={current}
            onSelect={setSelectedSlot}
          />
          <aside
            className="flex flex-col rounded-2xl border border-black/10 bg-white p-5 sm:p-6"
            aria-label="Detalle del objetivo seleccionado"
          >
            <p className="text-[10px] font-medium uppercase tracking-[0.17em] text-neutral-400">
              Detalle de la lectura
            </p>
            <h2 className="mt-2 text-xl font-medium tracking-[-0.035em]">
              Objetivo seleccionado
            </h2>
            <div
              className="mt-5 grid grid-cols-3 gap-2"
              aria-label="Seleccionar objetivo"
            >
              {slots.map((slot) => {
                const present = targets.some((target) => target.slot === slot)
                return (
                  <button
                    key={slot}
                    type="button"
                    disabled={!present}
                    aria-pressed={selected?.slot === slot}
                    onClick={() => setSelectedSlot(slot)}
                    className={`flex items-center justify-center gap-2 rounded-lg border px-3 py-3 text-xs transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black disabled:cursor-default disabled:text-neutral-300 ${selected?.slot === slot ? "border-black bg-neutral-50" : "border-black/10"}`}
                  >
                    <span
                      className="size-2 rounded-full"
                      style={{
                        backgroundColor: present
                          ? targetColors[slot - 1]
                          : "#e5e5e5",
                      }}
                    />
                    T{slot}
                  </button>
                )
              })}
            </div>
            {selected ? (
              <>
                <div className="mt-6 rounded-xl bg-[#121212] p-5 text-white">
                  <p className="text-xs text-white/45">Distancia calculada</p>
                  <p className="mt-4 font-mono text-4xl tracking-[-0.06em]">
                    {selected.distanceM.toFixed(2)}
                    <span className="ml-2 text-base text-white/40">m</span>
                  </p>
                  <p className="mt-4 text-[11px] text-white/45">
                    T{selected.slot} · {radarSourceLabel(selected.radarSource)} ·{" "}
                    {current
                      ? simulated
                        ? "Muestra simulada"
                        : "Lectura vigente"
                      : "Última lectura, pendiente de actualizar"}
                  </p>
                </div>
                <dl className="mt-6 grid grid-cols-2 gap-x-5 gap-y-6 text-sm">
                  <div>
                    <dt className="text-xs text-neutral-400">Posición X</dt>
                    <dd className="mt-2 font-mono">
                      {signed(selected.xMm / 1000, 3)} m
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-neutral-400">Posición Y</dt>
                    <dd className="mt-2 font-mono">
                      {signed(selected.yMm / 1000, 3)} m
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-neutral-400">
                      Velocidad reportada
                    </dt>
                    <dd className="mt-2 font-mono">
                      {signed(selected.speedCms / 100)} m/s
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-neutral-400">
                      Ángulo calculado
                    </dt>
                    <dd className="mt-2 font-mono">
                      {signed(selected.angleDeg, 1)}°
                    </dd>
                  </div>
                </dl>
              </>
            ) : (
              <div className="my-auto py-12 text-center">
                <Target
                  className="mx-auto size-8 text-neutral-300"
                  aria-hidden="true"
                />
                <p className="mt-4 text-sm font-medium">
                  {current ? "Sin objetivos detectados" : "Esperando lecturas"}
                </p>
                <p className="mx-auto mt-2 max-w-60 text-xs leading-relaxed text-neutral-400">
                  {current
                    ? "La última trama válida reportó cero objetivos."
                    : "Las coordenadas aparecerán cuando llegue una muestra válida del radar."}
                </p>
              </div>
            )}
          </aside>
        </div>

        <section className="overflow-hidden rounded-2xl border border-black/10 bg-white">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-black/10 px-5 py-5 sm:px-6">
            <div>
              <h2 className="text-base font-medium">Lecturas por objetivo</h2>
              <p className="mt-1 text-xs text-neutral-400">
                Coordenadas fusionadas por la PCB · distancia y ángulo calculados
                {reading?.updatedAt ? ` · ${formatTime(reading.updatedAt)}` : ""}
              </p>
            </div>
            <span className="rounded-md bg-neutral-100 px-2.5 py-1 font-mono text-[10px] text-neutral-500">
              {current ? "MUESTRA VIGENTE" : tableTargets.length ? "ÚLTIMO REPORTE · SIN VIGENCIA" : "SIN LECTURA VIGENTE"}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-167.5 text-left text-sm">
              <thead className="border-b border-black/5 text-[10px] uppercase tracking-wider text-neutral-400">
                <tr>
                  {[
                    "Objetivo",
                    "Origen",
                    "X (m)",
                    "Y (m)",
                    "Distancia (m)",
                    "Ángulo (°)",
                    "Velocidad (m/s)",
                  ].map((label) => (
                    <th
                      key={label}
                      scope="col"
                      className="px-5 py-3 font-medium"
                    >
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-black/5">
                {slots.map((slot) => {
                  const target = tableTargets.find((item) => item.slot === slot)
                  return (
                    <tr
                      key={slot}
                      className={selected?.slot === slot ? "bg-neutral-50" : ""}
                    >
                      <th scope="row" className="px-5 py-4 text-xs font-medium">
                        <span className="inline-flex items-center gap-2">
                          <span
                            className="size-2 rounded-full"
                            style={{
                              backgroundColor: target
                                ? targetColors[slot - 1]
                                : "#d4d4d4",
                            }}
                          />
                          T{slot}
                        </span>
                        {!target && (
                          <span className="ml-2 font-normal text-neutral-400">
                            {current ? "Sin objetivo" : "Sin lectura vigente"}
                          </span>
                        )}
                      </th>
                      {[
                        target ? radarSourceLabel(target.radarSource) : "—",
                        target ? signed(target.xMm / 1000, 3) : "—",
                        target ? signed(target.yMm / 1000, 3) : "—",
                        target?.distanceM.toFixed(2) ?? "—",
                        target ? signed(target.angleDeg, 1) : "—",
                        target ? signed(target.speedCms / 100) : "—",
                      ].map((value, index) => (
                        <td
                          key={index}
                          className="px-5 py-4 font-mono text-xs text-neutral-600"
                        >
                          {value}
                        </td>
                      ))}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </section>

        <div className="grid items-start gap-5 lg:grid-cols-2">
          <section className="rounded-2xl border border-black/10 bg-white p-5 sm:p-6">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-medium">Registro de eventos</h2>
              <Clock3 className="size-4 text-neutral-400" aria-hidden="true" />
            </div>
            <p className="mt-1 text-xs text-neutral-400">
              Eventos del dispositivo y actividad de esta sesión web
            </p>
            <ol className="mt-5 divide-y divide-black/5">
              {timeline.length === 0 ? (
                <li className="py-5 text-sm text-neutral-400">
                  Todavía no hay eventos registrados.
                </li>
              ) : (
                timeline.map((event) => (
                  <li key={event.id} className="flex gap-4 py-4">
                    <time
                      className="shrink-0 pt-0.5 font-mono text-[10px] text-neutral-400"
                      dateTime={new Date(event.timestamp).toISOString()}
                    >
                      {formatTime(event.timestamp)}
                    </time>
                    <div>
                      <p className="text-xs font-medium">
                        {event.event}
                        <span className="ml-2 text-[10px] font-normal text-neutral-400">
                          {event.source === "web"
                            ? "Web · esta sesión"
                            : event.source === "simulated"
                              ? "Simulado"
                              : "Dispositivo"}
                        </span>
                      </p>
                      <p className="mt-1 text-[11px] leading-relaxed text-neutral-400">
                        {event.detail}
                      </p>
                    </div>
                  </li>
                ))
              )}
            </ol>
          </section>
        </div>
      </div>
      <div role="tabpanel" id={`${viewId}-thermal-panel`} aria-labelledby={`${viewId}-thermal-tab`} hidden={view !== "thermal"} className="mx-auto max-w-360 px-5 pt-6 lg:px-8">
        <ThermalOverview />
      </div>
    </div>
  )
}
