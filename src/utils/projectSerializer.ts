import type { PreGameLink } from '../types/preGame'
import { readPreGameLink } from './preGameSnapshot'
import { readSmartCollections, type SmartCollection } from '@/stores/smartCollectionStore'
import { readTeamProfile, type TeamProfile } from '@/stores/teamProfileStore'
import { parsePlayerFeedback, type PlayerFeedback } from '@/stores/feedbackStore'
import { readKit, type GraphicsKit } from '@/stores/graphicsStore'
import { parseGraphicTitle, type GraphicTitle } from './titleGraphics'
import type { SpotlightLighting } from '@/export/annotationMotion'
import { parseNamedReels, type NamedReel } from '@/stores/reelStore'
import { readCamera, type CameraKey } from './camera'
import type { Annotation } from '@/stores/drawingStore'
import type { Clip } from '@/types/clip'
import { CLIP_COLORS } from '@/stores/clipStore'
import { unrevealedGeometry } from '@/export/reveal'
import { normalizeTags, clampNotes } from './clipTags'
import type { SpeedRegion } from './speedRegions'
import type { VoiceClip } from '@/types/voice'
import { sanitizeVoiceClips, voiceAudioKey } from './voiceClips'
import { getVoiceAudio } from '@/voice/voiceAudio'

export interface SerializedAnnotation {
  id: string
  type: string
  startTime: number
  endTime: number
  layer: number
  toolType: string
  fadeIn?: number
  fadeOut?: number
  drawIn?: number
  revealDelay?: number
  sequenceOrder?: number
  baseOpacity?: number
  pulse?: boolean
  spotlightLighting?: SpotlightLighting
  sequencePause?: number
  dashed?: boolean
  name?: string
  freezeDuration?: number
  freezeAuto?: boolean
  // Fabric.js object properties
  fabricData: {
    type: string
    left: number
    top: number
    width?: number
    height?: number
    radius?: number
    rx?: number
    ry?: number
    fill?: string
    stroke?: string
    strokeWidth?: number
    angle?: number
    /** Absent unless not Fabric's default ('left' / 'top' / 'butt' / 'miter'). */
    originX?: string
    originY?: string
    strokeLineCap?: string
    strokeLineJoin?: string
    scaleX?: number
    scaleY?: number
    opacity?: number
    flipX?: boolean
    flipY?: boolean
    skewX?: number
    skewY?: number
    src?: string
    graphicTitle?: GraphicTitle
    strokeDashArray?: number[]
    strokeUniform?: boolean
    /** Absent in files saved before styles existed; null means no shadow. */
    shadow?: { color: string; blur: number; offsetX: number; offsetY: number } | null
    // For lines
    x1?: number
    y1?: number
    x2?: number
    y2?: number
    // For paths (pen tool)
    path?: unknown[]
    // For text
    text?: string
    fontSize?: number
    fontFamily?: string
    /** Absent in files saved before text formatting existed. */
    fontWeight?: string | number
    fontStyle?: string
    underline?: boolean
    textPlate?: boolean
    // For groups
    objects?: SerializedFabricData[]
  }
}

/** Plain-JSON shape of a single serialized Fabric object. */
export type SerializedFabricData = SerializedAnnotation['fabricData']

export interface ProjectData {
  version: string
  name: string
  createdAt: string
  modifiedAt: string
  videoPath?: string
  graphics?: GraphicsKit
  teamProfile?: TeamProfile
  preGame?: PreGameLink
  smartCollections?: SmartCollection[]
  playerFeedback?: PlayerFeedback[]
  sourceDuration?: number
  audioMix?: { game: number; narration: number; duck: 'off' | 'low' | 'full' }
  inPoint: number | null
  outPoint: number | null
  annotations: SerializedAnnotation[]
  /** Added in project version 1.1; absent in older files. */
  clips?: Clip[]
  /** Added in project version 1.3; absent in older files. */
  speedRegions?: SpeedRegion[]
  camera?: CameraKey[]
  reels?: NamedReel[]
  /** Added in project version 1.5; absent in older files. */
  voiceClips?: SerializedVoiceClip[]
  /** Added in project version 1.6; absent in older files and in projects with no take. */
  voiceRecordings?: SerializedRecording[]
}

export type SerializedVoiceClip = VoiceClip & { data?: string }

export interface SerializedRecording {
  id: string
  mime: string
  data: string
}

/** Whether a project has anything worth saving: annotations, speed regions, clips or voice clips (counts). */
export function hasProjectContent(counts: { annotations: number; speedRegions: number; clips: number; voiceClips: number }): boolean {
  return counts.annotations > 0 || counts.speedRegions > 0 || counts.clips > 0 || counts.voiceClips > 0
}

function readBlobBytes(blob: Blob): Promise<Uint8Array> {
  if (typeof blob.arrayBuffer === 'function') return blob.arrayBuffer().then((buffer) => new Uint8Array(buffer))
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer))
    reader.onerror = () => reject(reader.error)
    reader.readAsArrayBuffer(blob)
  })
}

function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000
  let binary = ''
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary)
}

function base64ToBytes(data: string): Uint8Array<ArrayBuffer> | null {
  try {
    const binary = atob(data)
    const bytes = new Uint8Array(new ArrayBuffer(binary.length))
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
    return bytes
  } catch {
    return null
  }
}

// Immutable audio can be shared between autosaves. A discarded recording
// releases its cached encoding as soon as its Blob is no longer referenced.
const audioEncodings = new WeakMap<Blob, string>()
async function encodeAudio(blob: Blob) {
  const existing = audioEncodings.get(blob)
  if (existing !== undefined) return existing
  const encoded = bytesToBase64(await readBlobBytes(blob))
  audioEncodings.set(blob, encoded)
  return encoded
}

export async function serializeVoice(
  clips: VoiceClip[],
  getAudio: (id: string) => Blob | undefined = getVoiceAudio
): Promise<{ voiceClips: SerializedVoiceClip[]; voiceRecordings: SerializedRecording[] }> {
  const voiceClips: SerializedVoiceClip[] = []
  const voiceRecordings: SerializedRecording[] = []
  const recordings = new Map<string, SerializedRecording | null>()
  for (const clip of clips) {
    if (!clip.take) {
      const blob = getAudio(clip.id)
      if (!blob) continue
      voiceClips.push({ ...clip, data: await encodeAudio(blob) })
      continue
    }
    const key = voiceAudioKey(clip)
    if (!recordings.has(key)) {
      const blob = getAudio(key)
      recordings.set(
        key,
        blob ? { id: key, mime: clip.mime, data: await encodeAudio(blob) } : null
      )
    }
    const recording = recordings.get(key)
    if (!recording) continue
    if (!voiceRecordings.includes(recording)) voiceRecordings.push(recording)
    voiceClips.push({ ...clip })
  }
  return { voiceClips, voiceRecordings }
}

export function restoreVoiceClips(
  entries: unknown,
  recordings?: unknown
): { clips: VoiceClip[]; audio: Map<string, Blob> } {
  const clips: VoiceClip[] = []
  const audio = new Map<string, Blob>()
  if (!Array.isArray(entries)) return { clips, audio }
  const recordingData = new Map<string, { mime: unknown; data: unknown }>()
  if (Array.isArray(recordings)) {
    for (const recording of recordings) {
      if (!recording || typeof recording !== 'object') continue
      const { id, mime, data } = recording as { id?: unknown; mime?: unknown; data?: unknown }
      if (typeof id === 'string' && !recordingData.has(id)) recordingData.set(id, { mime, data })
    }
  }
  const clipIds = new Set<string>()
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object') continue
    const [clip] = sanitizeVoiceClips([{ ...entry, data: undefined }])
    if (!clip || clipIds.has(clip.id)) continue
    if (clip.take) {
      const key = voiceAudioKey(clip)
      if (!audio.has(key)) {
        const recording = recordingData.get(key)
        if (!recording || typeof recording.data !== 'string' || recording.data === '') continue
        const bytes = base64ToBytes(recording.data)
        if (!bytes) continue
        audio.set(key, new Blob([bytes], { type: clip.mime }))
      }
    } else {
      const { data } = entry as { data?: unknown }
      if (audio.has(clip.id) || typeof data !== 'string' || data === '') continue
      const bytes = base64ToBytes(data)
      if (!bytes) continue
      audio.set(clip.id, new Blob([bytes], { type: clip.mime }))
    }
    clipIds.add(clip.id)
    clips.push(clip)
  }
  return { clips, audio }
}

/**
 * A Fabric object viewed through every subclass field this module reads.
 * Fabric's own types put these on separate subclasses, but serialization
 * dispatches on `type` at runtime, so widen once here instead of casting
 * at each access.
 */
type SerializableFabricObject = fabric.Object & {
  graphicTitle?: GraphicTitle
  radius?: number
  rx?: number
  ry?: number
  x1?: number
  y1?: number
  x2?: number
  y2?: number
  path?: unknown[]
  text?: string
  fontSize?: number
  fontFamily?: string
  fontWeight?: string | number
  fontStyle?: string
  underline?: boolean
  textPlate?: boolean
  _objects?: SerializableFabricObject[]
}

function serializeShadow(shadow: unknown): { color: string; blur: number; offsetX: number; offsetY: number } | null {
  if (!shadow || typeof shadow !== 'object') return null
  const sh = shadow as { color?: string; blur?: number; offsetX?: number; offsetY?: number }
  return { color: sh.color ?? 'rgb(0,0,0)', blur: sh.blur ?? 0, offsetX: sh.offsetX ?? 0, offsetY: sh.offsetY ?? 0 }
}

// Serialize a Fabric.js object to plain JSON
export function serializeFabricObject(input: fabric.Object): SerializedAnnotation['fabricData'] {
  const obj = input as SerializableFabricObject
  const original = unrevealedGeometry(obj)
  const base = {
    type: obj.type || 'object',
    left: obj.left || 0,
    top: obj.top || 0,
    angle: obj.angle || 0,
    scaleX: original.scaleX || 1,
    scaleY: original.scaleY || 1,
    opacity: original.opacity ?? 1,
    fill: typeof obj.fill === 'string' ? obj.fill : undefined,
    stroke: obj.stroke,
    strokeWidth: obj.strokeWidth,
    shadow: serializeShadow(obj.shadow),
    ...(obj.flipX ? { flipX: true } : {}),
    ...(obj.flipY ? { flipY: true } : {}),
    ...(obj.skewX ? { skewX: obj.skewX } : {}),
    ...(obj.skewY ? { skewY: obj.skewY } : {}),
    ...(original.strokeDashArray?.length ? { strokeDashArray: [...original.strokeDashArray] } : {}),
    ...(obj.strokeUniform ? { strokeUniform: true } : {}),
    ...(obj.originX && obj.originX !== 'left' ? { originX: obj.originX as string } : {}),
    ...(obj.originY && obj.originY !== 'top' ? { originY: obj.originY as string } : {}),
    ...(obj.strokeLineCap && obj.strokeLineCap !== 'butt' ? { strokeLineCap: obj.strokeLineCap as string } : {}),
    ...(obj.strokeLineJoin && obj.strokeLineJoin !== 'miter' ? { strokeLineJoin: obj.strokeLineJoin as string } : {}),
  }

  switch (obj.type) {
    case 'image':
      return { ...base, src: (input as fabric.Image).getSrc() }
    case 'rect':
      return { ...base, width: obj.width, height: obj.height, ...(obj.rx ? { rx: obj.rx } : {}), ...(obj.ry ? { ry: obj.ry } : {}) }
    case 'circle':
      return { ...base, radius: obj.radius }
    case 'ellipse':
      return { ...base, rx: obj.rx, ry: obj.ry }
    case 'line':
      return { ...base, x1: obj.x1, y1: obj.y1, x2: obj.x2, y2: obj.y2 }
    case 'path':
      return { ...base, path: obj.path }
    case 'i-text':
    case 'text':
      return {
        ...base,
        text: obj.text,
        fontSize: obj.fontSize,
        fontFamily: obj.fontFamily,
        fontWeight: obj.fontWeight,
        fontStyle: obj.fontStyle,
        underline: !!obj.underline,
        textPlate: !!obj.textPlate,
      }
    case 'triangle':
      return { ...base, width: obj.width, height: obj.height }
    case 'group':
      return {
        ...base,
        ...(obj.graphicTitle ? { graphicTitle: obj.graphicTitle } : {}),
        objects: obj._objects?.map((o) => serializeFabricObject(o)) || []
      }
    default:
      return base
  }
}

// Serialize annotations to project data
export function serializeProject(
  annotations: Annotation[],
  videoPath?: string,
  inPoint?: number | null,
  outPoint?: number | null,
  projectName?: string,
  clips?: Clip[],
  speedRegions?: SpeedRegion[],
  voice?: SerializedVoiceClip[],
  voiceRecordings?: SerializedRecording[],
  camera?: CameraKey[],
  reels?: NamedReel[]
): ProjectData {
  const now = new Date().toISOString()

  return {
    version: reels?.length ? '1.8' : camera?.length || annotations.some(a => a.sequenceOrder != null || a.sequencePause != null) ? '1.7' : '1.6',
    ...(reels?.length ? { reels: parseNamedReels(reels) } : {}),
    ...(camera?.length ? { camera: readCamera(camera) } : {}),
    name: projectName || 'Untitled Project',
    createdAt: now,
    modifiedAt: now,
    videoPath,
    inPoint: inPoint ?? null,
    outPoint: outPoint ?? null,
    annotations: annotations.map(ann => {
      return {
        id: ann.id,
        type: ann.object?.type || 'unknown',
        startTime: ann.startTime,
        endTime: ann.endTime,
        layer: ann.layer,
        toolType: ann.toolType,
        fadeIn: ann.fadeIn,
        fadeOut: ann.fadeOut,
        drawIn: ann.drawIn,
        revealDelay: ann.revealDelay,
        sequenceOrder: ann.sequenceOrder,
        sequencePause: ann.sequencePause,
        baseOpacity: ann.baseOpacity,
        pulse: ann.pulse,
        spotlightLighting: ann.spotlightLighting,
        dashed: ann.dashed,
        name: ann.name,
        freezeDuration: ann.freezeDuration,
        freezeAuto: ann.freezeAuto,
        fabricData: serializeFabricObject(ann.object)
      }
    }),
    // Deep-copied so mutating the store afterwards can't reach back into a
    // project that has already been serialized (e.g. while a save is pending).
    clips: (clips ?? []).map((clip) => ({ ...clip })),
    speedRegions: (speedRegions ?? []).map((region) => ({ ...region })),
    voiceClips: (voice ?? []).map((clip) => ({ ...clip })),
    ...(voiceRecordings && voiceRecordings.length > 0 ? { voiceRecordings: voiceRecordings.map((recording) => ({ ...recording })) } : {}),
  }
}

// Export project to JSON string
export function exportProjectToJSON(project: ProjectData): string {
  return JSON.stringify(project, null, 2)
}

let importedClipIdCounter = 0
function generateImportedClipId(): string {
  importedClipIdCounter += 1
  return `clip-imported-${Date.now().toString(36)}-${importedClipIdCounter}`
}

/**
 * Filters and repairs a project file's `clips` array. Older files (version
 * < 1.1) have no `clips` field at all, which is treated as an empty list.
 * Entries with a non-finite or inverted/empty range are dropped outright;
 * entries missing `id`, `name` or `color` are repaired in place so a project
 * hand-edited or produced by another tool still loads. `tags`/`notes` were
 * added in version 1.2; a project saved before that (or a hand-edited entry)
 * gets `tags: []`/`notes: ''` defaults. Non-string tag entries are dropped
 * and the remainder run through the same normalization live edits use.
 */
export function sanitizeClips(raw: unknown): Clip[] {
  if (!Array.isArray(raw)) return []

  const result: Clip[] = []
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue
    const candidate = entry as Partial<Clip>
    const start = candidate.start
    const end = candidate.end
    if (typeof start !== 'number' || !Number.isFinite(start)) continue
    if (typeof end !== 'number' || !Number.isFinite(end)) continue
    if (end <= start) continue

    const id = typeof candidate.id === 'string' && candidate.id.length > 0
      ? candidate.id
      : generateImportedClipId()
    const name = typeof candidate.name === 'string' && candidate.name.length > 0
      ? candidate.name
      : `Clip ${result.length + 1}`
    const color = typeof candidate.color === 'string' && candidate.color.length > 0
      ? candidate.color
      : CLIP_COLORS[result.length % CLIP_COLORS.length]
    const tags = Array.isArray(candidate.tags)
      ? normalizeTags(candidate.tags.filter((tag): tag is string => typeof tag === 'string'))
      : []
    const notes = typeof candidate.notes === 'string' ? clampNotes(candidate.notes) : ''

    result.push({ id, name, start, end, color, tags, notes })
  }
  return result
}

// Import project from JSON string
export function importProjectFromJSON(json: string): ProjectData {
  try {
    const data = JSON.parse(json)

    // Validate required fields
    if (!data.version || !Array.isArray(data.annotations)) {
      throw new Error('Invalid project file format')
    }

    // Older files (version < 1.1) have no `clips` field; leave it undefined
    // so callers' `project.clips ?? []` keeps working unchanged. When present,
    // sanitize so a hand-edited or malformed entry can't reach the app.
    if (data.reels !== undefined) data.reels = parseNamedReels(data.reels)
    if (data.camera !== undefined) data.camera = readCamera(data.camera)
    if (data.clips !== undefined) {
      data.clips = sanitizeClips(data.clips)
    }

    // Duration and fps aren't known here; the store does the full cleanup
    // (sanitizeSpeedRegions) when the regions are put in it.
    if (data.speedRegions !== undefined) {
      data.speedRegions = Array.isArray(data.speedRegions)
        ? data.speedRegions.filter((entry: unknown) => entry && typeof entry === 'object')
        : []
    }

    if (data.voiceClips !== undefined && !Array.isArray(data.voiceClips)) data.voiceClips = []
    if (data.voiceRecordings !== undefined && !Array.isArray(data.voiceRecordings)) data.voiceRecordings = []

    if (data.graphics !== undefined) data.graphics = readKit(data.graphics)
    if (data.preGame !== undefined) data.preGame = readPreGameLink(data.preGame)
    if (data.teamProfile !== undefined) data.teamProfile = readTeamProfile(data.teamProfile)
    if (data.smartCollections !== undefined) data.smartCollections = readSmartCollections(data.smartCollections)
    if (data.playerFeedback !== undefined) data.playerFeedback = parsePlayerFeedback(data.playerFeedback)
    const mix = data.audioMix
    if (mix && (![mix.game, mix.narration].every(n => Number.isFinite(n) && n >= 0 && n <= 1)
      || !['off', 'low', 'full'].includes(mix.duck))) delete data.audioMix
    if (!(Number.isFinite(data.sourceDuration) && data.sourceDuration > 0)) delete data.sourceDuration
    return data as ProjectData
  } catch (e) {
    throw new Error(`Failed to parse project file: ${e instanceof Error ? e.message : 'Unknown error'}`)
  }
}

// Recreate Fabric.js object from serialized data
export function deserializeFabricObject(fabric: any, data: SerializedAnnotation['fabricData'], images?: ReadonlyMap<string, HTMLImageElement>): any | null {
  const commonProps = {
    left: data.left,
    top: data.top,
    angle: data.angle,
    scaleX: data.scaleX,
    scaleY: data.scaleY,
    opacity: data.opacity,
    fill: data.fill,
    stroke: data.stroke,
    strokeWidth: data.strokeWidth,
    selectable: true,
    evented: true,
    flipX: data.flipX === true,
    flipY: data.flipY === true,
    skewX: data.skewX ?? 0,
    skewY: data.skewY ?? 0,
    ...(data.strokeUniform ? { strokeUniform: true } : {}),
    ...(Array.isArray(data.strokeDashArray) && data.strokeDashArray.length <= 32 &&
      data.strokeDashArray.every(n => Number.isFinite(n) && n >= 0) && data.strokeDashArray.some(n => n > 0)
      ? { strokeDashArray: [...data.strokeDashArray] } : {}),
    ...(data.originX ? { originX: data.originX } : {}),
    ...(data.originY ? { originY: data.originY } : {}),
    ...(data.strokeLineCap ? { strokeLineCap: data.strokeLineCap } : {}),
    ...(data.strokeLineJoin ? { strokeLineJoin: data.strokeLineJoin } : {}),
  }

  // Files saved with a stored shadow rebuild exactly that; older files keep the legacy glow.
  const hasStoredShadow = data.shadow !== undefined
  const storedShadow = data.shadow ? new fabric.Shadow(data.shadow) : undefined
  const shadow = hasStoredShadow ? storedShadow : data.stroke ? new fabric.Shadow({
    color: data.stroke,
    blur: 12,
    offsetX: 0,
    offsetY: 0,
  }) : undefined

  switch (data.type) {
    case 'image': {
      const image = data.src && images?.get(data.src)
      return image ? new fabric.Image(image, commonProps) : null
    }
    case 'rect':
      return new fabric.Rect({
        rx: data.rx ?? 0,
        ry: data.ry ?? 0,
        ...commonProps,
        width: data.width,
        height: data.height,
        shadow,
      })

    case 'circle':
      return new fabric.Circle({
        ...commonProps,
        radius: data.radius,
        shadow,
      })

    case 'ellipse':
      return new fabric.Ellipse({
        ...commonProps,
        rx: data.rx,
        ry: data.ry,
        shadow,
      })

    case 'line':
      return new fabric.Line([data.x1, data.y1, data.x2, data.y2], {
        ...commonProps,
        shadow,
      })

    case 'path':
      return new fabric.Path(data.path, {
        ...commonProps,
        shadow,
      })

    case 'i-text':
    case 'text':
      return new (data.type === 'text' ? fabric.Text : fabric.IText)(data.text || '', {
        ...commonProps,
        fontSize: data.fontSize,
        fontFamily: data.fontFamily,
        fontWeight: data.fontWeight ?? 'normal',
        fontStyle: data.fontStyle ?? 'normal',
        underline: data.underline ?? false,
        textPlate: data.textPlate ?? false,
        ...(hasStoredShadow ? { shadow } : {}),
      })

    case 'triangle':
      return new fabric.Triangle({
        ...commonProps,
        width: data.width,
        height: data.height,
        shadow,
      })

    case 'group': {
      const objects = data.objects?.map((o: SerializedAnnotation['fabricData']) => deserializeFabricObject(fabric, o, images)) || []
      if (objects.length === 0 || objects.some((o: unknown) => !o)) return null
      const group = new fabric.Group(objects, commonProps)
      if (data.graphicTitle) group.graphicTitle = parseGraphicTitle(data.graphicTitle)
      return group
    }

    default:
      return null
  }
}
