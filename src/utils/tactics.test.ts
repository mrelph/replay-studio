import { describe, expect, it, vi } from 'vitest'
import { fabric } from '@/lib/fabric'
import { stepLiveReveal } from '@/export/liveReveal'
import { computeFrameSignature } from '@/export/spanBuilder'
import { deserializeFabricObject, serializeFabricObject } from './projectSerializer'
import {
  parseTacticsPlay, readTacticsTemplates, saveTacticsTemplates, tacticsArrow, tacticsCueOpacity, tacticsHighlightVisual,
  tacticsLaneProgress, tacticsPosition, upsertTacticsKey, type TacticsLane, type TacticsPlay, type TacticsPlayer,
} from './tactics'
import { applyTacticsMotion, buildTacticsGraphic, readTacticsGraphic } from './tacticsFabric'
import { TACTICS_STARTERS } from './tacticsStarters'

const player: TacticsPlayer = {
  id: 'p1',
  label: '88',
  keys: [{ time: 0, x: 0.2, y: 0.25 }, { time: 1, x: 0.8, y: 0.75 }],
}
const play: TacticsPlay = {
  name: 'Breakout',
  duration: 4,
  ghosts: true,
  actual: { players: [player], lanes: [] },
  recommended: { players: [], lanes: [] },
}

describe('tactical plays', () => {
  it('inserts and replaces bounded keyframes while preserving their time order', () => {
    const next = upsertTacticsKey(player, 0.5001, { x: -0.5, y: 2 })
    expect(next.keys.map(key => key.time)).toEqual([0, 0.5, 1])
    expect(next.keys[1]).toEqual({ time: 0.5, x: 0.04, y: 0.96 })
    const replacement = upsertTacticsKey(next, 0.5, { x: 0.5, y: 0.5 })
    expect(replacement.keys[1]).toEqual({ time: 0.5, x: 0.5, y: 0.5 })
    expect(tacticsPosition(replacement, 0.5)).toMatchObject({ x: 0.5, y: 0.5 })
    expect(tacticsPosition(player, 0.25)).toMatchObject({ x: 0.29375, y: 0.328125 })
    expect(tacticsPosition(player, 2)).toMatchObject({ x: 0.8, y: 0.75 })
  })

  it('validates templates with ordered starting keyframes and finite coordinates', () => {
    expect(parseTacticsPlay(play)).toEqual(play)
    for (const keys of [[], [...player.keys].reverse(), [{ time: 0, x: NaN, y: 0.5 }]]) {
      expect(parseTacticsPlay({ ...play, actual: { players: [{ ...player, keys }], lanes: [] } })).toBeNull()
    }
    expect(parseTacticsPlay({ ...play, duration: Infinity })).toBeNull()
  })

  it('advances a curved arrow and its tangent together while leaving old lanes static', () => {
    const lane: TacticsLane = { id: 'a', kind: 'arrow', from: { x: 0, y: 0 }, to: { x: 1, y: 0 }, timing: { start: 0.25, end: 0.75 } }
    expect(tacticsLaneProgress(lane, 0)).toBe(0)
    expect(tacticsLaneProgress(lane, 0.5)).toBe(0.5)
    expect(tacticsLaneProgress(lane, 0.9)).toBe(1)
    expect(tacticsLaneProgress({ ...lane, timing: undefined }, 0)).toBe(1)
    const midway = tacticsArrow(lane, point => point, 0.1, 0.5)
    expect(midway.tip).toEqual({ x: 0.5, y: 0.12 })
    expect(midway.left.x).toBeCloseTo(midway.right.x)
    expect(midway.left.x).toBeLessThan(midway.tip.x)
    expect(tacticsArrow(lane, point => point, 0.1).tip).toEqual(lane.to)
  })

  it('times a pulsing highlight and coverage zone independently', () => {
    const zone = { start: 0.15, end: 0.55 }
    const highlight = { style: 'pulse' as const, start: 0.2, end: 0.8 }
    expect(tacticsCueOpacity(zone, 0.1)).toBe(0)
    expect(tacticsCueOpacity(zone, 0.18)).toBeCloseTo(0.5)
    expect(tacticsCueOpacity(zone, 0.45)).toBe(1)
    expect(tacticsCueOpacity(zone, 0.6)).toBe(0)
    expect(tacticsHighlightVisual(highlight, 0.18).opacity).toBe(0)
    expect(tacticsHighlightVisual(highlight, 0.35).scale).toBeGreaterThan(1.4)
    expect(tacticsHighlightVisual(highlight, 0.82).opacity).toBe(0)
    expect(tacticsCueOpacity({ start: 0, end: 1 }, 1)).toBe(1)
  })

  it('samples the same playhead when a freeze and a reveal delay affect play and export', () => {
    const annotation = { id: 'play', toolType: 'tactical-play', startTime: 4, endTime: 4.03, drawIn: 4, revealDelay: 0.5 }
    const live = stepLiveReveal({
      annotations: [annotation], prevTime: 4, time: 4, playing: false,
      autoHold: { time: 4, startedAt: 0, endedAt: null }, now: 2000, fps: 30, armed: new Map(),
    }).get(annotation.id)
    const [frame] = computeFrameSignature([annotation], 4, 12, () => 2)
    expect(live).toEqual({ fraction: 0.375, due: true })
    expect(frame.revealBucket / frame.revealSteps).toBe(live?.fraction)
  })

  it('reopens legacy templates and preserves the cue timing and output on newer sequences', () => {
    const previous = localStorage.getItem('replay-studio-tactical-plays')
    try {
      localStorage.setItem('replay-studio-tactical-plays', JSON.stringify([play]))
      expect(readTacticsTemplates()).toEqual([{ play }])
      const [starter, comparison] = TACTICS_STARTERS
      expect(parseTacticsPlay(starter.play)).toEqual(starter.play)
      expect(parseTacticsPlay(comparison.play)).toEqual(comparison.play)
      const { recommended } = starter.play
      const [zone] = recommended.zones ?? []
      expect(parseTacticsPlay({ ...starter.play, recommended: { ...recommended, zones: [{ ...zone, timing: { start: 0.8, end: 0.1 } }] } })).toBeNull()
      saveTacticsTemplates([starter, comparison, { play }])
      expect(readTacticsTemplates()).toEqual([starter, comparison, { play }])
    } finally {
      if (previous === null) localStorage.removeItem('replay-studio-tactical-plays')
      else localStorage.setItem('replay-studio-tactical-plays', previous)
    }
  })

  it('draws identical arrow geometry and highlight positions in live, reopened, and export clones', async () => {
    const context = { measureText: (text: string) => ({ width: text.length * 8 }) }
    const mock = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as unknown as CanvasRenderingContext2D)
    try {
      const { play } = TACTICS_STARTERS[0]
      const object = buildTacticsGraphic({ play, output: 'recommended', width: 1000, height: 600 })
      const checkFrame = (group: fabric.Group, progress: number) => {
        applyTacticsMotion(group, progress)
        const children = group.getObjects()
        const firstLane = children[children.length - 4]
        const token = children[children.length - 1] as fabric.Group
        const translate = vi.fn()
        const curve = vi.fn()
        const stroke = vi.fn()
        firstLane.drawObject({
          save: vi.fn(), restore: vi.fn(), translate, beginPath: vi.fn(), moveTo: vi.fn(), quadraticCurveTo: curve, stroke,
          lineTo: vi.fn(), fill: vi.fn(), setLineDash: vi.fn(),
        } as unknown as CanvasRenderingContext2D)
        const [,,,, groupX, groupY] = firstLane.calcTransformMatrix()
        const [, , , , playerX, playerY] = token.calcTransformMatrix()
        return { stroke: stroke.mock.calls.length, curve: curve.mock.calls[0], x: groupX + (translate.mock.calls[0]?.[0] ?? 0),
          y: groupY + (translate.mock.calls[0]?.[1] ?? 0), playerX, playerY }
      }
      expect(checkFrame(object, 0.1).stroke).toBe(0)
      const frame = checkFrame(object, 0.4)
      expect(frame.stroke).toBe(1)
      expect(frame.x).toBeCloseTo(0)
      expect(frame.y).toBeCloseTo(0)
      const finished = checkFrame(object, 1)
      expect(frame.curve?.[2]).toBeLessThan(finished.curve?.[2])
      const project = deserializeFabricObject(fabric, serializeFabricObject(object)) as fabric.Group
      const clone = await new Promise<fabric.Group>(resolve => object.clone((value: fabric.Group) => resolve(value)))
      for (const restored of [project, clone]) {
        expect(readTacticsGraphic(restored)?.play).toEqual(play)
        const restoredFrame = checkFrame(restored, 0.4)
        expect(restoredFrame.stroke).toBe(1)
        expect(restoredFrame.curve).toEqual(frame.curve)
        expect(restoredFrame.x).toBeCloseTo(frame.x)
        expect(restoredFrame.y).toBeCloseTo(frame.y)
        expect(restoredFrame.playerX).toBeCloseTo(frame.playerX)
        expect(restoredFrame.playerY).toBeCloseTo(frame.playerY)
      }
    } finally {
      mock.mockRestore()
    }
  })

  it('keeps the animated player in position through Fabric project and undo serialization', async () => {
    const context = { measureText: (text: string) => ({ width: text.length * 8 }) }
    const mock = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as unknown as CanvasRenderingContext2D)
    try {
      const object = buildTacticsGraphic({ play, output: 'actual', width: 1000, height: 600 })
      const assertPosition = (group: fabric.Group, progress: number, x: number, y: number) => {
        expect(readTacticsGraphic(group)?.play).toEqual(play)
        applyTacticsMotion(group, progress)
        const objects = group.getObjects()
        const token = objects[objects.length - 1]
        const [, , , , left, top] = token.calcTransformMatrix()
        expect(left).toBeCloseTo(x, 2)
        expect(top).toBeCloseTo(y, 2)
        expect(group.getObjects()[0].opacity).toBe(0)
      }
      assertPosition(object, 0, 200, 150)
      assertPosition(object, 0.5, 500, 300)
      assertPosition(object, 1, 800, 450)
      const project = deserializeFabricObject(fabric, serializeFabricObject(object)) as fabric.Group
      assertPosition(project, 0, 200, 150)
      assertPosition(project, 1, 800, 450)
      const clone = await new Promise<fabric.Group>(resolve => object.clone((value: fabric.Group) => resolve(value)))
      assertPosition(clone, 0.5, 500, 300)

      const still = document.createElement('img')
      Object.defineProperties(still, { naturalWidth: { value: 200 }, naturalHeight: { value: 120 } })
      still.src = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg=='
      const compared = buildTacticsGraphic({
        play: { ...play, recommended: play.actual }, output: 'comparison', width: 1000, height: 600,
      }, still)
      const reopened = deserializeFabricObject(
        fabric, serializeFabricObject(compared), new Map([[still.src, still]]),
      ) as fabric.Group
      expect(reopened.getObjects().filter(object => object instanceof fabric.Image)).toHaveLength(2)
      applyTacticsMotion(reopened, 0.5)
      const [actual, recommended] = reopened.getObjects().slice(-2).map(token => token.calcTransformMatrix())
      expect(actual[4]).toBeCloseTo(252.5)
      expect(recommended[4]).toBeCloseTo(747.5)
      expect(actual[5]).toBeCloseTo(300)
      expect(recommended[5]).toBeCloseTo(300)
    } finally {
      mock.mockRestore()
    }
  })
})
