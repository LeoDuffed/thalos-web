import { getReadingState, isRecent } from "./telemetry.ts"
import type { DeviceStatus, RadarReading } from "./telemetry.ts"

export const RADAR_HOLD_MS = 1500
export type RadarDetection = { session: string; reading: RadarReading }

// Se conserva en useState desde el evento de Firebase. Los latidos y las
// lecturas vacias no cambian la hora de esta ultima deteccion.
export function retainRadarDetection(previous: RadarDetection | null, candidate: RadarReading | null, session: string | null): RadarDetection | null {
  if (!session) return null
  const retained = previous?.session === session ? previous : null
  if (candidate?.valid && candidate.targets.length > 0 && candidate.updatedAt !== null) {
    if (retained?.reading.updatedAt != null && candidate.updatedAt < retained.reading.updatedAt) return retained
    return { session, reading: candidate }
  }
  return retained
}

export function selectRadarReading(latest: RadarReading | null, detection: RadarDetection | null,
  session: string | null, status: DeviceStatus, now: number, connected: boolean) {
  // Una nueva deteccion se muestra enseguida, con sus coordenadas actuales.
  if (latest?.valid && latest.targets.length > 0) return { reading: latest, holding: false }
  const retained = detection && detection.session === session ? detection.reading : null
  const holding = !!retained && retained.source === (latest?.source ?? retained.source) &&
    isRecent(retained.updatedAt, now, RADAR_HOLD_MS) && getReadingState(retained, status, now, connected).current
  return { reading: holding ? retained : latest, holding }
}
