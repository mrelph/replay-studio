import { isLogo, type GraphicsKit } from '@/stores/graphicsStore'
import { wrapText } from '@/export/titleCard'
import { SEASON_REEL_WIDTH as WIDTH, SEASON_REEL_HEIGHT as HEIGHT } from '@/types/seasonExport'

const headingFont = '650 148px "Oswald Variable", Impact, sans-serif'

export async function drawIntro(title: string, context: string, brand?: Pick<GraphicsKit,'primary'|'accent'|'logo'>): Promise<Uint8Array> {
  await document.fonts.load(headingFont, title).catch(() => undefined)
  const canvas = document.createElement('canvas')
  canvas.width = WIDTH
  canvas.height = HEIGHT
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Could not draw the opening title')

  const background = ctx.createLinearGradient(0, 0, WIDTH, HEIGHT)
  background.addColorStop(0, '#081620')
  background.addColorStop(0.57, '#142d3c')
  background.addColorStop(1, brand?.primary ?? '#0b5760')
  ctx.fillStyle = background
  ctx.fillRect(0, 0, WIDTH, HEIGHT)

  // A cropped rink diagram gives the title motion room without competing with its text.
  ctx.save()
  ctx.translate(1550, 480)
  ctx.rotate(-0.38)
  ctx.strokeStyle = 'rgba(135, 236, 225, .2)'
  ctx.lineWidth = 4
  ctx.beginPath()
  ctx.roundRect(-420, -550, 1100, 1100, 164)
  ctx.stroke()
  ctx.beginPath()
  ctx.moveTo(60, -550)
  ctx.lineTo(60, 550)
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(60, 0, 174, 0, 2 * Math.PI)
  ctx.stroke()
  ctx.restore()

  const inset = 142
  if (brand?.logo && isLogo(brand.logo)) {
    const logo = new Image()
    logo.src = brand.logo
    await logo.decode()
    const scale = Math.min(230 / logo.naturalWidth, 175 / logo.naturalHeight)
    ctx.drawImage(logo, inset, 85, logo.naturalWidth * scale, logo.naturalHeight * scale)
  }
  ctx.fillStyle = brand?.accent ?? '#71efda'
  ctx.fillRect(inset, 310, 102, 7)
  const lines = wrapText(title, headingFont, WIDTH - inset * 2, 2, (value, font) => {
    ctx.font = font
    return ctx.measureText(value).width
  })
  ctx.textBaseline = 'top'
  ctx.font = headingFont
  ctx.fillStyle = '#f2fffd'
  ctx.shadowColor = 'rgba(3, 16, 23, .8)'
  ctx.shadowBlur = 28
  lines.forEach((line, index) => ctx.fillText(line, inset, 362 + index * 172))
  ctx.shadowBlur = 0
  ctx.font = '500 36px "Inter Variable", system-ui, sans-serif'
  ctx.fillStyle = '#bbdbde'
  ctx.fillText(context, inset, 390 + lines.length * 172, WIDTH - inset * 2)
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((png) => png ? resolve(png) : reject(new Error('Could not save the opening title')), 'image/png')
  })
  return new Uint8Array(await blob.arrayBuffer())
}
