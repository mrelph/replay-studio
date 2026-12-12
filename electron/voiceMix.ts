// Voice clips mixed over an encode job's audio (pure: argv pieces and validation).
// The renderer places each recording on the output timeline (src/export/voiceMix.ts);
// here the base audio is ducked under the playing clips and the recordings are
// cut, delayed into place and summed with it.

export const MAX_VOICE_RECORDINGS = 40
export const MAX_VOICE_TRACKS = 400
export const MAX_VOICE_DUCK_WINDOWS = 400
export const MAX_VOICE_BYTES = 64 * 1024 * 1024
/** Upper bound on a track's offset, outStart and duration, keeping sample numbers plain integers. */
export const MAX_VOICE_SECONDS = 86400
/** Seconds the duck takes to ramp down (and back up) inside each window's edges. */
export const DUCK_RAMP_SECONDS = 0.15
// Same rate as AUDIO_SAMPLE_RATE in clipExport.ts, so every amix input matches.
const SAMPLE_RATE = 48000
/** Seconds each exact run fades in and out over, so its cut edges do not click. */
const RUN_FADE_SECONDS = 0.005

export interface VoiceGraphInput {
  /** ffmpeg input index of each recording. */
  recordingInputs: number[]
  tracks: { recording: number; offset: number; outStart: number; duration: number; exact: boolean }[]
  duckWindows: { start: number; end: number }[]
  duckGain: number
  narrationGain?: number
  totalDuration: number
}

function num(value: number): string {
  return String(Number(value.toFixed(6)))
}

/** volume expression: 1 outside the windows, duckGain inside, linear over 0.15 s at each edge. */
export function duckVolumeExpr(windows: { start: number; end: number }[], duckGain: number): string {
  if (windows.length === 0) return '1'
  const ramp = num(DUCK_RAMP_SECONDS)
  const envelopes = windows.map(
    (w) => `min(clip((t-${num(w.start)})/${ramp},0,1),clip((${num(w.end)}-t)/${ramp},0,1))`
  )
  return `1-${num(1 - duckGain)}*min(1,${envelopes.join('+')})`
}

/** Filter parts that turn `[baseLabel]` plus the voice inputs into `[outLabel]`. */
export function voiceFilterParts(baseLabel: string, outLabel: string, input: VoiceGraphInput): string[] {
  const parts: string[] = []
  let base = baseLabel
  if (input.duckWindows.length > 0 && input.duckGain !== 1) {
    const expr = duckVolumeExpr(input.duckWindows, input.duckGain).replace(/,/g, '\\,')
    parts.push(`[${baseLabel}]volume=volume='${expr}':eval=frame[${baseLabel}_duck]`)
    base = `${baseLabel}_duck`
  }
  const uses = input.recordingInputs.map((_, r) => input.tracks.filter((track) => track.recording === r).length)
  uses.forEach((count, r) => {
    if (count < 2) return
    const outs = Array.from({ length: count }, (_, j) => `[vrec${r}_${j}]`).join('')
    parts.push(`[${input.recordingInputs[r]}:a]asplit=${count}${outs}`)
  })
  const taken = uses.map(() => 0)
  const narrationVolume = input.narrationGain !== undefined && input.narrationGain !== 1
    ? `volume=${num(input.narrationGain)},`
    : ''
  const voiceLabels = input.tracks.map((track, k) => {
    const label = `voice${k}`
    const source = uses[track.recording] > 1 ? `[vrec${track.recording}_${taken[track.recording]++}]` : `[${input.recordingInputs[track.recording]}:a]`
    const format = `${source}aresample=${SAMPLE_RATE},aformat=sample_fmts=fltp:channel_layouts=stereo,${narrationVolume}`
    if (track.exact) {
      const duration = Math.min(track.duration, input.totalDuration - track.outStart)
      const startSample = Math.round(track.offset * SAMPLE_RATE)
      const endSample = Math.max(startSample + 1, Math.round((track.offset + duration) * SAMPLE_RATE))
      const fadeOut = Math.max(0, duration - RUN_FADE_SECONDS)
      parts.push(
        format +
          `asetpts=PTS-STARTPTS,atrim=start_sample=${startSample}:end_sample=${endSample},asetpts=N/SR/TB,` +
          `afade=t=in:d=${num(RUN_FADE_SECONDS)},afade=t=out:st=${num(fadeOut)}:d=${num(RUN_FADE_SECONDS)},` +
          `adelay=delays=${Math.round(track.outStart * SAMPLE_RATE)}S:all=1[${label}]`
      )
      return `[${label}]`
    }
    // atrim treats 0 as "no limit"; amix's duration=first drops anything past the end anyway.
    const duration = Math.max(0.001, Math.min(track.duration, input.totalDuration - track.outStart))
    parts.push(
      format + `asetpts=PTS-STARTPTS,atrim=duration=${num(duration)},adelay=delays=${Math.round(track.outStart * 1000)}:all=1[${label}]`
    )
    return `[${label}]`
  })
  parts.push(`[${base}]${voiceLabels.join('')}amix=inputs=${voiceLabels.length + 1}:normalize=0:duration=first[${outLabel}]`)
  return parts
}

function isNonNegative(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

function isSeconds(value: unknown): value is number {
  return isNonNegative(value) && value <= MAX_VOICE_SECONDS
}

export function validateVoiceMix(voice: unknown): string | null {
  if (!voice || typeof voice !== 'object') return 'Invalid voice mix'
  const { recordings, tracks, duckWindows, duckGain, narrationGain } = voice as Record<string, unknown>
  if (!Array.isArray(recordings) || recordings.length === 0) return 'Invalid voice mix: no recordings'
  if (recordings.length > MAX_VOICE_RECORDINGS) return `Too many voice clips (max ${MAX_VOICE_RECORDINGS})`
  let bytes = 0
  for (const data of recordings) {
    // A tag check rather than instanceof: IPC may deliver a Uint8Array or a Buffer, possibly from another realm.
    if (Object.prototype.toString.call(data) !== '[object Uint8Array]' || (data as Uint8Array).byteLength === 0) {
      return 'Invalid voice track data'
    }
    bytes += (data as Uint8Array).byteLength
  }
  if (bytes > MAX_VOICE_BYTES) return 'Voice audio is too large for one export (max 64 MB)'
  if (!Array.isArray(tracks) || tracks.length === 0) return 'Invalid voice mix: no tracks'
  if (tracks.length > MAX_VOICE_TRACKS) return `Too many voice pieces (max ${MAX_VOICE_TRACKS})`
  for (const track of tracks) {
    if (!track || typeof track !== 'object') return 'Invalid voice track'
    const { recording, offset, outStart, duration, exact } = track as Record<string, unknown>
    if (!Number.isInteger(recording) || (recording as number) < 0 || (recording as number) >= recordings.length) {
      return 'Invalid voice track recording'
    }
    if (typeof exact !== 'boolean') return 'Invalid voice track'
    if (!isSeconds(offset) || !isSeconds(outStart) || !isSeconds(duration) || duration === 0) return 'Invalid voice track timing'
  }
  if (!Array.isArray(duckWindows) || duckWindows.length > MAX_VOICE_DUCK_WINDOWS) return 'Invalid voice duck windows'
  for (const w of duckWindows) {
    if (!w || typeof w !== 'object') return 'Invalid voice duck window'
    const { start, end } = w as Record<string, unknown>
    if (!isSeconds(start) || !isSeconds(end) || end < start) return 'Invalid voice duck window'
  }
  if (!isNonNegative(duckGain) || duckGain > 1) return 'Invalid voice duck gain'
  if (narrationGain !== undefined && (!isNonNegative(narrationGain) || narrationGain > 1)) return 'Invalid narration volume'
  return null
}
