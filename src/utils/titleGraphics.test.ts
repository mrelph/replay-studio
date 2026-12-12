import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { fabric } from '@/lib/fabric'
import { useDrawingStore } from '@/stores/drawingStore'
import type { GraphicsKit } from '@/stores/graphicsStore'
import { useVideoStore } from '@/stores/videoStore'
import { deserializeFabricObject, serializeFabricObject } from '@/utils/projectSerializer'
import { commitTitle } from './titleCommands'
import { buildTitle, emptyTitle, placeTitle, readGraphicTitle, restyleTitle, titleLogoSource } from './titleGraphics'

const broadcast: GraphicsKit = { style: 'broadcast', primary: '#3DF3A6', accent: '#9CBCE0', team: 'River Hawks', logo: '' }
const player = { ...emptyTitle('player-nameplate'), text: 'Maya Lee', detail: 'Right wing', number: '07' }
const canvasContext = HTMLCanvasElement.prototype.getContext
let canvas: fabric.Canvas | undefined

beforeAll(() => {
  const context = new Proxy({} as Record<string, unknown>, {
    get(target, prop: string) {
      if (prop in target) return target[prop]
      if (prop === 'measureText') return (text: string) => ({ width: text.length * 220 })
      if (prop === 'canvas') return { width: 0, height: 0, getAttribute: () => null, setAttribute: () => undefined }
      return () => undefined
    },
  })
  HTMLCanvasElement.prototype.getContext = (() => context) as unknown as HTMLCanvasElement['getContext']
})

afterEach(() => {
  canvas?.dispose()
  canvas = undefined
  useDrawingStore.setState({ canvas: null, annotations: [], undoStack: [], redoStack: [], selectedAnnotationId: null })
  useVideoStore.getState().reset()
})

afterAll(() => {
  HTMLCanvasElement.prototype.getContext = canvasContext
})

describe('title graphics', () => {
  it('keeps the player details and title anchor when a project rebuilds the Fabric group', () => {
    const original = buildTitle(player, broadcast)
    placeTitle(original, player.kind, 1920, 1080)
    const rebuilt: fabric.Group = deserializeFabricObject(fabric, serializeFabricObject(original))
    expect(readGraphicTitle(rebuilt)).toEqual(player)
    expect(rebuilt.getObjects().filter((child): child is fabric.Text => child instanceof fabric.Text).map((child) => child.text))
      .toEqual(['07', 'Maya Lee', 'Right wing'])
    expect(rebuilt.getBoundingRect()).toEqual(original.getBoundingRect())
  })

  it('fits a wrapped teaching caption inside the safe area of portrait footage', () => {
    const text = 'Stay between the puck carrier and the middle of the ice. Match their speed before closing the gap.'
    const caption = { ...emptyTitle('teaching-caption'), text }
    const group = buildTitle(caption, broadcast)
    const labels = group.getObjects().filter((child): child is fabric.Text => child instanceof fabric.Text)
    expect(labels.length).toBeGreaterThan(1)
    expect(labels.map((label) => label.text).join(' ')).toBe(text)
    placeTitle(group, caption.kind, 1080, 1920)
    const box = group.getBoundingRect()
    expect(box.left).toBeGreaterThan(0)
    expect(box.left + box.width).toBeLessThan(1080)
    expect(box.top + box.height).toBeLessThan(1920)
  })

  it('restyles the brand without changing the lower third content or placement', () => {
    const title = { ...emptyTitle('lower-third'), text: 'Zone entry', detail: 'Second period' }
    const group = buildTitle(title, broadcast)
    placeTitle(group, title.kind, 1920, 1080)
    const bounds = group.getBoundingRect()
    restyleTitle(group, { ...broadcast, style: 'minimal', team: 'Glacier', primary: '#FFAA00' })
    expect(readGraphicTitle(group)).toEqual(title)
    expect(group.getBoundingRect()).toEqual(bounds)
    expect(group.getObjects()[1].fill).toBe('#FFAA00')
    expect((group.getObjects()[5] as fabric.Text).text).toBe('GLACIER')
  })

  it('round-trips a logo as an embedded image while preserving its aspect ratio', () => {
    const image = document.createElement('img')
    image.src = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg=='
    Object.defineProperties(image, { naturalWidth: { value: 220 }, naturalHeight: { value: 80 } })
    const logo = emptyTitle('logo')
    const group = buildTitle(logo, broadcast, image)
    placeTitle(group, logo.kind, 1920, 1080)
    const rebuilt: fabric.Group = deserializeFabricObject(fabric, serializeFabricObject(group), new Map([[image.src, image]]))
    expect(titleLogoSource(rebuilt)).toBe(image.src)
    const rebuiltImage = rebuilt.getObjects().find((child) => child instanceof fabric.Image)
    expect(rebuiltImage?.getScaledWidth()).toBeCloseTo(154)
    expect(rebuiltImage?.getScaledHeight()).toBeCloseTo(56)
  })

  it('keeps timing, stacking and a custom timeline label when editing, and restores content on undo and redo', async () => {
    canvas = new fabric.Canvas(document.createElement('canvas'), { width: 960, height: 540 })
    canvas.setZoom(0.5)
    const state = useDrawingStore.getState()
    state.setCanvas(canvas)
    useVideoStore.setState({ currentTime: 11, duration: 12 })
    await commitTitle(player, broadcast)
    const [placed] = useDrawingStore.getState().annotations
    expect(placed).toMatchObject({ startTime: 11, endTime: 12, name: 'Maya Lee', toolType: 'player-nameplate' })
    placed.object.set({ left: 243, top: 870, scaleX: 1.2, angle: 4, flipX: true })
    state.updateAnnotation(placed.id, { startTime: 3, endTime: 7, layer: 2, name: 'Watch #07' })
    state.addAnnotation({ id: 'mark', object: new fabric.Rect({ width: 8, height: 8 }), toolType: 'rectangle', startTime: 3, endTime: 7, layer: 2 })

    const [selection] = useDrawingStore.getState().annotations
    const revised = { ...player, text: 'Captain Maya Lee', detail: 'Center' }
    await commitTitle(revised, broadcast, selection)
    const [edited] = useDrawingStore.getState().annotations
    expect(edited).toMatchObject({ id: placed.id, startTime: 3, endTime: 7, layer: 2, name: 'Watch #07' })
    expect(edited.object).toMatchObject({ left: 243, top: 870, scaleX: 1.2, angle: 4, flipX: true })
    expect(readGraphicTitle(edited.object)).toEqual(revised)
    expect(canvas.getObjects()[0]).toBe(edited.object)
    expect(canvas.getActiveObject()).toBe(edited.object)

    state.undo()
    expect(readGraphicTitle(useDrawingStore.getState().annotations[0].object)).toEqual(player)
    state.redo()
    expect(readGraphicTitle(useDrawingStore.getState().annotations[0].object)).toEqual(revised)
  })
})
