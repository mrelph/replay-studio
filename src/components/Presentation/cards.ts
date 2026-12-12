import { wrapText } from '@/export/titleCard'
import type { GraphicsKit } from '@/stores/graphicsStore'
import { tacticsArrow, tacticsPosition, type TacticsScene } from '@/utils/tactics'

export const SLIDE_WIDTH = 1920
export const SLIDE_HEIGHT = 1080
export const BOARD_WIDTH = 1560
export const BOARD_HEIGHT = 690
export type CardKind = 'opening' | 'chapter' | 'diagram' | 'discussion'
export type CardDesign = {
  kind: CardKind
  title: string
  subtitle: string
  scene?: TacticsScene
}
export type SlideBrand = Pick<GraphicsKit, 'team' | 'primary' | 'accent' | 'logo'>

const labels: Record<CardKind, string> = {
  opening: 'Team film session', chapter: 'Chapter', diagram: 'Tactical diagram', discussion: 'Discussion',
}
const oswald = (size: number) => `600 ${size}px "Oswald Variable", Impact, sans-serif`
const inter = (size: number, weight = 500) => `${weight} ${size}px "Inter Variable", system-ui, sans-serif`

function line(ctx: CanvasRenderingContext2D, x: number, y: number, toX: number, toY: number) {
  ctx.beginPath()
  ctx.moveTo(x, y)
  ctx.lineTo(toX, toY)
  ctx.stroke()
}

function circle(ctx: CanvasRenderingContext2D, x: number, y: number, radius: number) {
  ctx.beginPath()
  ctx.arc(x, y, radius, 0, Math.PI * 2)
  ctx.stroke()
}

export function drawRink(ctx: CanvasRenderingContext2D, width: number, height: number) {
  const inset = height * 0.035
  ctx.fillStyle = '#081724'
  ctx.fillRect(0, 0, width, height)
  ctx.beginPath()
  ctx.roundRect(inset, inset, width - inset * 2, height - inset * 2, height * 0.16)
  ctx.fillStyle = '#142c3b'
  ctx.fill()
  ctx.lineWidth = 3
  ctx.strokeStyle = '#638293'
  ctx.stroke()
  ctx.strokeStyle = '#9b5c70'
  line(ctx, width * 0.5, inset, width * 0.5, height - inset)
  ctx.strokeStyle = '#416996'
  for (const x of [0.34, 0.66]) line(ctx, width * x, inset, width * x, height - inset)
  circle(ctx, width * 0.5, height * 0.5, height * 0.13)
  ctx.strokeStyle = '#9b5c70'
  for (const x of [0.19, 0.81]) {
    for (const y of [0.29, 0.71]) circle(ctx, width * x, height * y, height * 0.11)
  }
  ctx.strokeStyle = '#416996'
  for (const x of [0.075, 0.925]) {
    ctx.beginPath()
    ctx.roundRect(width * x - 22, height * 0.5 - 43, 44, 86, 10)
    ctx.fillStyle = '#234768'
    ctx.fill()
    ctx.stroke()
  }
}

function drawDiagram(ctx: CanvasRenderingContext2D, scene: TacticsScene, accent: string) {
  ctx.save()
  ctx.translate((SLIDE_WIDTH - BOARD_WIDTH) / 2, 268)
  drawRink(ctx, BOARD_WIDTH, BOARD_HEIGHT)
  const place = ({ x, y }: { x: number; y: number }) => ({ x: x * BOARD_WIDTH, y: y * BOARD_HEIGHT })
  const unit = BOARD_HEIGHT / 180
  ctx.strokeStyle = accent
  ctx.fillStyle = accent
  ctx.lineWidth = unit * 0.9
  ctx.lineCap = 'round'
  for (const lane of scene.lanes) {
    const { path, head } = tacticsArrow(lane, place, unit * 2)
    ctx.setLineDash(lane.kind === 'pass' ? [unit * 3, unit * 2] : [])
    ctx.stroke(new Path2D(path))
    ctx.fill(new Path2D(head))
  }
  ctx.setLineDash([])
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.lineWidth = unit * 0.8
  for (const player of scene.players) {
    const { x, y } = place(tacticsPosition(player, 0))
    ctx.beginPath()
    ctx.arc(x, y, unit * 4.2, 0, Math.PI * 2)
    ctx.fillStyle = accent
    ctx.fill()
    ctx.strokeStyle = '#0b1724'
    ctx.stroke()
    ctx.font = inter(unit * (player.label.length > 2 ? 3.1 : 4.7), 750)
    ctx.fillStyle = '#071420'
    ctx.fillText(player.label || '•', x, y + 0.5)
  }
  ctx.restore()
}

export async function loadSlideLogo(url: string) {
  if (!url) return
  const image = new Image()
  image.src = url
  await image.decode().catch(() => undefined)
  return image.naturalWidth ? image : undefined
}

export function paintSlide(canvas: HTMLCanvasElement, card: CardDesign, brand: SlideBrand, logo?: HTMLImageElement) {
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Could not draw the presentation slide.')
  const diagram = card.kind === 'diagram' && card.scene
  const left = 180
  ctx.save()
  ctx.scale(canvas.width / SLIDE_WIDTH, canvas.height / SLIDE_HEIGHT)
  ctx.fillStyle = '#08131e'
  ctx.fillRect(0, 0, SLIDE_WIDTH, SLIDE_HEIGHT)
  const lighting = ctx.createLinearGradient(160, 940, 1700, 0)
  lighting.addColorStop(0, '#051018')
  lighting.addColorStop(0.62, brand.primary + '68')
  lighting.addColorStop(1, brand.primary + 'b0')
  ctx.fillStyle = lighting
  ctx.fillRect(0, 0, SLIDE_WIDTH, SLIDE_HEIGHT)

  ctx.save()
  ctx.translate(1570, 525)
  ctx.rotate(-0.25)
  ctx.strokeStyle = '#ffffff22'
  ctx.lineWidth = 3
  ctx.beginPath()
  ctx.roundRect(-315, -490, 900, 980, 160)
  ctx.stroke()
  line(ctx, 105, -490, 105, 490)
  circle(ctx, 105, 0, 152)
  circle(ctx, 105, 0, 14)
  ctx.restore()

  ctx.fillStyle = brand.accent
  ctx.fillRect(0, 0, 15, SLIDE_HEIGHT)
  ctx.fillRect(left, 94, 60, 5)
  ctx.textBaseline = 'top'
  ctx.textAlign = 'left'
  ctx.font = inter(26, 750)
  ctx.fillStyle = '#e7f4f6'
  ctx.fillText(labels[card.kind].toUpperCase(), left, 120, 940)
  if (logo) {
    const ratio = Math.min(105 / logo.naturalWidth, 105 / logo.naturalHeight)
    const w = logo.naturalWidth * ratio
    const h = logo.naturalHeight * ratio
    ctx.drawImage(logo, 1740 - w, 77, w, h)
  }
  ctx.textAlign = 'right'
  ctx.font = inter(28, 650)
  ctx.fillStyle = '#d2e4e9'
  if (brand.team) ctx.fillText(brand.team, logo ? 1605 : 1740, 120, 500)
  ctx.textAlign = 'left'

  const textWidth = diagram ? BOARD_WIDTH : 1480
  const titleSize = diagram ? 67 : card.kind === 'opening' ? 152 : 126
  const heading = oswald(titleSize)
  const measure = (line: string, font: string) => {
    ctx.font = font
    return ctx.measureText(line).width
  }
  const title = wrapText(card.title || labels[card.kind], heading, textWidth, diagram ? 1 : 2, measure)
  const subtitleFont = inter(diagram ? 29 : 45)
  const subtitle = wrapText(card.subtitle, subtitleFont, textWidth - 20, diagram ? 1 : 3, measure)
  const lineHeight = Math.round(titleSize * 1.13)
  const subtitleLeading = diagram ? 34 : 62
  const start = diagram ? 172 : 528 - (lineHeight * title.length + (subtitle.length ? 55 + subtitle.length * subtitleLeading : 0)) / 2
  ctx.font = heading
  ctx.fillStyle = '#f5fdff'
  title.forEach((value, index) => ctx.fillText(value, left, start + index * lineHeight, textWidth))
  if (diagram) drawDiagram(ctx, card.scene!, brand.accent)
  ctx.font = subtitleFont
  ctx.fillStyle = '#d2e4e9'
  const captionY = diagram ? 991 : start + title.length * lineHeight + 45
  subtitle.forEach((value, index) => ctx.fillText(value, left, captionY + index * subtitleLeading, textWidth))
  ctx.restore()
}

export async function renderSlide(card: CardDesign, brand: SlideBrand): Promise<Uint8Array> {
  const [logo] = await Promise.all([
    loadSlideLogo(brand.logo),
    document.fonts?.load(oswald(126)).catch(() => undefined),
    document.fonts?.load(inter(45)).catch(() => undefined),
  ])
  const canvas = document.createElement('canvas')
  canvas.width = SLIDE_WIDTH
  canvas.height = SLIDE_HEIGHT
  paintSlide(canvas, card, brand, logo)
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(png => png ? resolve(png) : reject(new Error('Could not save the presentation slide.')), 'image/png')
  })
  return new Uint8Array(await blob.arrayBuffer())
}
