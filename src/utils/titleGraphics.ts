import { fabric } from '@/lib/fabric'
import type { GraphicsKit } from '@/stores/graphicsStore'

export const TITLE_KINDS = ['lower-third', 'player-nameplate', 'teaching-caption', 'logo'] as const
export type TitleKind = typeof TITLE_KINDS[number]

export const TITLE_LABELS: Record<TitleKind, string> = {
  'lower-third': 'Lower third',
  'player-nameplate': 'Player nameplate',
  'teaching-caption': 'Teaching caption',
  logo: 'Logo',
}

export const TITLE_TEXT_LIMIT = 120
export const CAPTION_TEXT_LIMIT = 240
export const TITLE_DETAIL_LIMIT = 100

/** Content and kind are persisted as graphicTitle on the root Fabric group. */
export interface GraphicTitle {
  kind: TitleKind
  text: string
  detail: string
  number: string
}

type TitleGroup = fabric.Group & { graphicTitle?: GraphicTitle }

export function emptyTitle(kind: TitleKind): GraphicTitle {
  return { kind, text: '', detail: '', number: '' }
}

export function parseGraphicTitle(raw: unknown): GraphicTitle | undefined {
  if (!raw || typeof raw !== 'object') return
  const { kind, text, detail, number } = raw as Partial<GraphicTitle>
  if (!kind || !TITLE_KINDS.includes(kind)) return
  if (kind === 'logo') return emptyTitle(kind)
  const limit = kind === 'teaching-caption' ? CAPTION_TEXT_LIMIT : TITLE_TEXT_LIMIT
  return {
    kind,
    text: typeof text === 'string' ? (kind === 'teaching-caption' ? text : text.replace(/\s+/g, ' ')).trim().slice(0, limit) : '',
    detail: typeof detail === 'string' && kind !== 'teaching-caption' ? detail.replace(/\s+/g, ' ').trim().slice(0, TITLE_DETAIL_LIMIT) : '',
    number: kind === 'player-nameplate' && typeof number === 'string' && /^\d{1,3}$/.test(number) ? number : '',
  }
}

export function readGraphicTitle(object: fabric.Object | null | undefined): GraphicTitle | undefined {
  if (object?.type === 'group') return parseGraphicTitle((object as TitleGroup).graphicTitle)
}

export function titleTimelineName(title: GraphicTitle): string {
  return title.text ? title.text.replace(/\s+/g, ' ').slice(0, TITLE_TEXT_LIMIT) : TITLE_LABELS[title.kind]
}

const TEXT_LIGHT = '#F5F8FC'
const TEXT_SECONDARY = '#CAD8EA'
const SKINS = {
  broadcast: { plate: 'rgba(9,16,27,0.96)', main: 1, trim: 1, shadow: 'rgba(0,0,0,0.38)' },
  coaching: { plate: 'rgba(25,38,57,0.97)', main: 1, trim: 0.4, shadow: 'rgba(0,0,0,0.28)' },
  minimal: { plate: 'rgba(8,13,22,0.80)', main: 0.56, trim: 0, shadow: 'rgba(0,0,0,0)' },
} satisfies Record<GraphicsKit['style'], { plate: string; main: number; trim: number; shadow: string }>

function rectangle(left: number, top: number, width: number, height: number, radius = 0) {
  return new fabric.Rect({ left, top, width, height, rx: radius, ry: radius, strokeWidth: 0 })
}

function textLine(text: string, size: number, weight: number, options?: fabric.TextOptions) {
  return new fabric.Text(text, {
    fontFamily: 'Arial',
    fontSize: size,
    fontWeight: weight,
    fill: TEXT_LIGHT,
    strokeWidth: 0,
    originY: 'center',
    ...options,
  })
}

function fitLine(line: fabric.Text, text: string, size: number, maxWidth: number) {
  line.set({ text, fontSize: size })
  const width = line.width ?? 0
  if (width > maxWidth) line.set('fontSize', size * maxWidth / width)
}

function plate(width: number, height: number) {
  return [
    rectangle(0, 0, width, height, 10),
    rectangle(0, 8, 6, height - 16, 3),
    rectangle(18, 0, 62, 3, 1.5),
  ]
}

function lowerThird(title: GraphicTitle) {
  const heading = textLine('', 46, 700, { left: 30, top: 63 })
  const subtitle = textLine('', 24, 400, { left: 31, top: 104, fill: TEXT_SECONDARY })
  const team = textLine('', 17, 700, { left: 31, top: 24 })
  fitLine(heading, title.text, 46, 548)
  fitLine(subtitle, title.detail, 24, 548)
  return [...plate(610, 128), heading, subtitle, team]
}

function nameplate(title: GraphicTitle) {
  const textStart = title.number ? 132 : 30
  const width = 582
  const heading = textLine('', 43, 700, { left: textStart, top: title.detail ? 46 : 59 })
  const position = textLine('', 23, 700, { left: textStart + 1, top: 86, fill: TEXT_SECONDARY })
  const jersey = rectangle(17, 14, 96, 90, 7)
  const number = textLine(title.number, 47, 700, { originX: 'center', left: 65, top: 59 })
  fitLine(heading, title.text, 43, width - textStart - 28)
  fitLine(position, title.detail, 23, width - textStart - 28)
  fitLine(number, title.number, 47, 80)
  return [...plate(width, 118), jersey, number, heading, position]
}

function wrapCaption(text: string, size: number, maxWidth: number): string[] {
  const measure = textLine('', size, 700)
  const lines: string[] = []
  for (const paragraph of text.split(/\r?\n/)) {
    let line = ''
    for (const word of paragraph.trim().split(/\s+/).filter(Boolean)) {
      const candidate = line ? `${line} ${word}` : word
      measure.set('text', candidate)
      if (line && (measure.width ?? 0) > maxWidth) {
        lines.push(line)
        line = word
      } else {
        line = candidate
      }
    }
    if (line) lines.push(line)
  }
  return lines
}

function teachingCaption(title: GraphicTitle) {
  const width = 1020
  const maxTextWidth = width - 76
  let size = 36
  let lines = wrapCaption(title.text, size, maxTextWidth)
  if (lines.length > 3) {
    size = 31
    lines = wrapCaption(title.text, size, maxTextWidth)
  }
  if (lines.length > 4) lines = [...lines.slice(0, 3), lines.slice(3).join(' ')]
  const lineHeight = 45
  const height = lineHeight * Math.max(1, lines.length) + 34
  const labels = lines.map((line, index) => {
    const label = textLine('', size, 700, { originX: 'center', left: width / 2, top: 17 + lineHeight * (index + 0.5) })
    fitLine(label, line, size, maxTextWidth)
    return label
  })
  return [...plate(width, height), ...labels]
}

function logoPlate(image: HTMLImageElement) {
  const width = 200
  const height = 142
  const logo = new fabric.Image(image, { left: width / 2, top: height / 2, originX: 'center', originY: 'center', strokeWidth: 0 })
  const scale = Math.min((width - 46) / Math.max(1, image.naturalWidth), (height - 26) / Math.max(1, image.naturalHeight))
  logo.set({ scaleX: scale, scaleY: scale })
  return [...plate(width, height), logo]
}

function labelColor(color: string) {
  const [red, green, blue] = new fabric.Color(color).getSource().map((channel) => {
    const s = channel / 255
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  return (0.2126 * red + 0.7152 * green + 0.0722 * blue) > 0.179 ? '#000000' : '#FFFFFF'
}

/** Update the visual kit and team line in place, preserving the graphic's transform and content. */
export function restyleTitle(group: fabric.Group, kit: GraphicsKit): void {
  const title = readGraphicTitle(group)
  if (!title) return
  const [surface, primary, accent, fourth, fifth, sixth] = group.getObjects()
  if (!surface || !primary || !accent) return
  const skin = SKINS[kit.style]

  surface.set({
    fill: skin.plate,
    shadow: new fabric.Shadow({ color: skin.shadow, offsetY: 4, blur: 14 }),
  })
  primary.set({ fill: kit.primary, opacity: skin.main })
  accent.set({ fill: kit.accent, opacity: skin.trim })
  if (title.kind === 'player-nameplate') {
    fourth?.set({ fill: kit.primary, opacity: title.number ? 1 : 0 })
    fifth?.set('fill', labelColor(kit.primary))
  }
  if (title.kind === 'lower-third' && fourth && fifth && sixth instanceof fabric.Text) {
    const team = kit.team.replace(/\s+/g, ' ').trim().toUpperCase()
    const top = surface.top ?? 0
    fitLine(sixth, team, 17, 548)
    sixth.set('fill', TEXT_SECONDARY)
    fourth.set('top', top + (team ? (title.detail ? 63 : 77) : title.detail ? 46 : 64))
    fifth.set('top', top + (team ? 104 : 91))
  }
  group.set('dirty', true)
}

/** Generate one native Fabric overlay for live playback, the project and export. */
export function buildTitle(title: GraphicTitle, kit: GraphicsKit, image?: HTMLImageElement): fabric.Group {
  const content = parseGraphicTitle(title) ?? emptyTitle('lower-third')
  let objects: fabric.Object[]
  switch (content.kind) {
    case 'lower-third': objects = lowerThird(content); break
    case 'player-nameplate': objects = nameplate(content); break
    case 'teaching-caption': objects = teachingCaption(content); break
    case 'logo':
      if (!image) throw new Error('Choose a team logo in Look.')
      objects = logoPlate(image)
      break
  }
  // The plate's shadow extends beyond the children's bounds.
  const group: TitleGroup = new fabric.Group(objects, { objectCaching: false })
  group.graphicTitle = content
  restyleTitle(group, kit)
  return group
}

export function titleLogoSource(object: fabric.Object): string {
  if (object instanceof fabric.Group && readGraphicTitle(object)?.kind === 'logo') {
    const logo = object.getObjects().find((child): child is fabric.Image => child instanceof fabric.Image)
    return logo?.getSrc() ?? ''
  }
  return ''
}

/** Position in video-native coordinates, with title-safe margins for landscape and portrait footage. */
export function placeTitle(group: fabric.Group, kind: TitleKind, width: number, height: number): void {
  const scale = Math.min(width / 1220, height / 1080)
  const margin = Math.min(width, height) * 0.055
  group.set({ scaleX: scale, scaleY: scale })
  if (kind === 'logo') {
    group.set({ originX: 'right', originY: 'top', left: width - margin, top: margin })
  } else if (kind === 'teaching-caption') {
    group.set({ originX: 'center', originY: 'bottom', left: width / 2, top: height - margin })
  } else {
    group.set({ originX: 'left', originY: 'bottom', left: margin, top: height - margin })
  }
  group.setCoords()
}
