import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { toast } from '@/components/ui/Toast'
import { useVideoStore } from '@/stores/videoStore'
import { useDrawingStore } from '@/stores/drawingStore'
import { useVoiceStore } from '@/stores/voiceStore'
import { useAppStore } from '@/stores/appStore'
import { useSpeedStore } from '@/stores/speedStore'
import { frameStart, timeForFrame } from '@/utils/frames'
import type { VoiceClip } from '@/types/voice'
import type { VoiceRecorder } from './recorder'
import type { TakeRecorder } from './takeAudio'
import { decodeTakeAudio } from './takeAudio'
import { beginVoiceRecording, cancelVoiceRecording, setVoiceRecorderFactory } from './voiceRecording'
import { crossedHold, playVoiceClip, setVoicePlayerFactory } from './voicePlayback'
import { clearVoiceAudio, setVoiceAudio } from './voiceAudio'
import {
  toggleTake,
  endTake,
  cancelTake,
  takeRunning,
  useTakeRecording,
  setTakeRecorderFactory,
  exportBlockedByTake,
  playerHolds,
  discardTake,
  takeLogging,
  takeResumeSkips,
} from './takeRecording'

vi.mock('@/components/ui/Toast', () => ({ toast: vi.fn() }))
vi.mock('./takeAudio', () => ({ decodeTakeAudio: vi.fn(() => Promise.resolve(null)), startTakeRecorder: vi.fn() }))

const FPS = 30

class FakeVideo extends EventTarget {
  paused: boolean
  currentTime: number
  constructor(paused: boolean, currentTime: number) {
    super()
    this.paused = paused
    this.currentTime = currentTime
  }
  pause() {
    if (this.paused) return
    this.paused = true
    this.dispatchEvent(new Event('pause'))
  }
  play() {
    this.paused = false
    this.dispatchEvent(new Event('play'))
  }
  seek(time: number) {
    this.currentTime = time
    this.dispatchEvent(new Event('seeking'))
  }
}

let clock: number
let started: number
let endedCallbacks: (() => void)[]
let recorders: { stop: ReturnType<typeof vi.fn>; cancel: ReturnType<typeof vi.fn> }[]
let stopResult: { blob: Blob; mime: string } | null
const blob = new Blob(['take'])
const realAddTake = useVoiceStore.getState().addTake
const addTake = vi.fn((pieces: VoiceClip[], audio: Blob) => realAddTake(pieces, audio))

function setup(video: FakeVideo) {
  useVideoStore.setState({
    videoElement: video as unknown as HTMLVideoElement,
    fps: FPS,
    duration: 60,
    reverseRate: 0,
    shuttleBaseRate: null,
    slowRecording: null,
    playbackRate: 1,
    autoHold: null,
    inPoint: null,
    outPoint: null,
    isLooping: false,
    currentTime: video.currentTime,
  })
}

const settle = () => vi.advanceTimersByTimeAsync(120)

async function finish(ending: Promise<void> = toggleTake()) {
  await vi.advanceTimersByTimeAsync(120)
  await ending
}

function savedPieces(): VoiceClip[] {
  expect(addTake).toHaveBeenCalledTimes(1)
  return addTake.mock.calls[0][0]
}

function shape(pieces: VoiceClip[]) {
  return pieces.map((p) => ({ frozen: p.frozen, startTime: +p.startTime.toFixed(4), duration: +p.duration.toFixed(4) }))
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.mocked(toast).mockClear()
  vi.mocked(decodeTakeAudio).mockClear()
  addTake.mockClear()
  clock = 0
  started = 0
  endedCallbacks = []
  recorders = []
  stopResult = { blob, mime: 'audio/webm' }
  setTakeRecorderFactory(async (onEnded) => {
    started += 1
    endedCallbacks.push(onEnded)
    const recorder = { now: () => clock, stop: vi.fn(async () => stopResult), cancel: vi.fn() }
    recorders.push(recorder)
    return recorder as unknown as TakeRecorder
  })
  useVoiceStore.setState({ clips: [], selectedId: null, addTake })
  useDrawingStore.setState({ annotations: [] })
  useSpeedStore.setState({ regions: [] })
  useAppStore.setState({ exportRunning: false })
})

afterEach(() => {
  cancelTake()
  cancelVoiceRecording()
  setTakeRecorderFactory(null)
  setVoiceRecorderFactory(null)
  useVoiceStore.setState({ addTake: realAddTake })
  useVideoStore.setState({ videoElement: null, autoHold: null })
  delete (window as { electronAPI?: unknown }).electronAPI
  vi.useRealTimers()
})

describe('take recording: start', () => {
  it.each([
    ['reversing', { reverseRate: 2 }],
    ['shuttling', { shuttleBaseRate: 1 }],
    ['recording slow motion', { slowRecording: { startSrc: 1, at: 0, speed: 0.5 } }],
  ])('is refused while %s', async (_name, patch) => {
    setup(new FakeVideo(false, 1))
    useVideoStore.setState(patch)
    await toggleTake()
    expect(started).toBe(0)
    expect(takeRunning()).toBe(false)
    expect(useTakeRecording.getState().take).toBeNull()
  })

  it('is refused without a video', async () => {
    useVideoStore.setState({ videoElement: null })
    await toggleTake()
    expect(started).toBe(0)
  })

  it('is refused while an export runs', async () => {
    setup(new FakeVideo(false, 1))
    useAppStore.setState({ exportRunning: true })
    await toggleTake()
    expect(started).toBe(0)
  })

  it('is refused while a release 1 recording runs', async () => {
    setup(new FakeVideo(false, 1))
    setVoiceRecorderFactory(async () => ({ stop: vi.fn(async () => null), cancel: vi.fn() }) as unknown as VoiceRecorder)
    await beginVoiceRecording()
    await toggleTake()
    expect(started).toBe(0)
  })

  it('is refused when the speed is not 1x, with a toast', async () => {
    setup(new FakeVideo(false, 1))
    useVideoStore.setState({ playbackRate: 0.5 })
    await toggleTake()
    expect(started).toBe(0)
    expect(toast).toHaveBeenCalledWith('info', 'Set the speed to 1x to record')
  })

  it('a refused microphone shows release 1\'s message and records nothing', async () => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Win32')
    setup(new FakeVideo(false, 1))
    window.electronAPI = { requestMicrophone: async () => false } as never
    await toggleTake()
    expect(started).toBe(0)
    expect(toast).toHaveBeenCalledWith('error', 'Microphone not available')
    expect(takeRunning()).toBe(false)
    expect(useTakeRecording.getState().take).toBeNull()
  })

  it('is running from the microphone wait on, and a second toggle during the wait cancels it', async () => {
    setup(new FakeVideo(false, 1))
    window.electronAPI = { requestMicrophone: () => new Promise((r) => setTimeout(() => r(true), 500)) } as never
    const pending = toggleTake()
    expect(takeRunning()).toBe(true)
    await toggleTake()
    await vi.advanceTimersByTimeAsync(500)
    await pending
    expect(takeRunning()).toBe(false)
    expect(recorders[0].cancel).toHaveBeenCalled()
    expect(addTake).not.toHaveBeenCalled()
  })

  it('blocks slow-motion recording while it runs', async () => {
    setup(new FakeVideo(false, 1))
    await toggleTake()
    useVideoStore.getState().beginSlowRecording()
    expect(useVideoStore.getState().slowRecording).toBeNull()
  })

  it('blocks exports while it runs, with a toast', async () => {
    setup(new FakeVideo(false, 1))
    expect(exportBlockedByTake()).toBe(false)
    await toggleTake()
    expect(exportBlockedByTake()).toBe(true)
    expect(toast).toHaveBeenCalledWith('info', expect.stringContaining('take'))
  })
})

describe('take recording: the log', () => {
  it('paused, play, pause on a later frame, stop: frozen, playing and frozen pieces over the recorder\'s blob', async () => {
    const video = new FakeVideo(true, 2)
    setup(video)
    await toggleTake()
    expect(useTakeRecording.getState().take).not.toBeNull()
    clock = 3
    video.play()
    clock = 6
    video.currentTime = 5
    video.pause()
    clock = 8
    await finish()
    expect(shape(savedPieces())).toEqual([
      { frozen: true, startTime: 2, duration: 3 },
      { frozen: false, startTime: 2, duration: 3 },
      { frozen: true, startTime: 5, duration: 2 },
    ])
    expect(addTake.mock.calls[0][1]).toBe(blob)
    const takeId = savedPieces()[0].take!.id
    expect(decodeTakeAudio).toHaveBeenCalledWith(takeId, blob)
    expect(toast).not.toHaveBeenCalled()
    expect(takeRunning()).toBe(false)
    expect(useTakeRecording.getState().take).toBeNull()
  })

  it('a paused take runs through a step to the next frame: two frozen pieces', async () => {
    const video = new FakeVideo(true, timeForFrame(60, FPS))
    setup(video)
    await toggleTake()
    clock = 2
    video.seek(timeForFrame(61, FPS))
    expect(takeRunning()).toBe(true)
    clock = 4
    await finish()
    const pieces = savedPieces()
    expect(pieces.map((p) => p.frozen)).toEqual([true, true])
    expect(pieces[1].startTime).toBe(timeForFrame(61, FPS))
    expect(toast).not.toHaveBeenCalled()
  })

  it('a seek onto the same frame (the draw-frame snap) adds no stop', async () => {
    const video = new FakeVideo(true, timeForFrame(60, FPS))
    setup(video)
    await toggleTake()
    clock = 1
    video.seek(timeForFrame(60, FPS) + 0.001)
    clock = 2
    await finish()
    expect(shape(savedPieces())).toEqual([{ frozen: true, startTime: +timeForFrame(60, FPS).toFixed(4), duration: 2 }])
  })

  it('the player\'s own hold during play adds no stop', async () => {
    const video = new FakeVideo(false, 1)
    setup(video)
    await toggleTake()
    clock = 0.5
    useVideoStore.getState().beginAutoHold(1.5)
    video.seek(1.5)
    video.pause()
    clock = 1.5
    useVideoStore.getState().endAutoHold()
    video.play()
    clock = 3
    await finish()
    expect(shape(savedPieces())).toEqual([{ frozen: false, startTime: 1, duration: 3 }])
  })

  it.each(['play heard at once', 'play heard after the element resumed'])('a hold that ends by its own resume leaves no start time for the next stop (%s)', async (order) => {
    const video = new FakeVideo(false, 1)
    setup(video)
    await toggleTake()
    clock = 0.5
    useVideoStore.getState().beginAutoHold(1.5)
    video.seek(1.5)
    video.pause()
    clock = 1.5
    useVideoStore.getState().endAutoHold()
    if (order === 'play heard at once') video.play()
    else {
      video.paused = false
      video.dispatchEvent(new Event('play'))
    }
    clock = 2.6
    video.currentTime = 3
    video.pause()
    clock = 2.75
    video.play()
    clock = 3
    await finish()
    expect(shape(savedPieces())).toEqual([{ frozen: false, startTime: 1, duration: 3 }])
  })

  it('a user pause during the player\'s hold adds a stop that arrived when the hold began', async () => {
    const video = new FakeVideo(false, 1)
    setup(video)
    await toggleTake()
    clock = 0.5
    useVideoStore.getState().beginAutoHold(1.5)
    video.seek(1.5)
    video.pause()
    clock = 0.65
    // The player's pause handler clears the hold before the take hears the pause.
    useVideoStore.getState().clearAutoHold()
    video.dispatchEvent(new Event('pause'))
    clock = 0.75
    video.play()
    clock = 2
    await finish()
    expect(shape(savedPieces())).toEqual([
      { frozen: false, startTime: 1, duration: 0.5 },
      { frozen: true, startTime: 1.5, duration: 0.25 },
      { frozen: false, startTime: 1.5, duration: 1.25 },
    ])
  })

  it('drawing during the player\'s hold adds a stop from the moment the hold began', async () => {
    const video = new FakeVideo(false, 1)
    setup(video)
    await toggleTake()
    clock = 0.5
    useVideoStore.getState().beginAutoHold(timeForFrame(45, FPS))
    video.seek(timeForFrame(45, FPS))
    video.pause()
    clock = 0.65
    useVideoStore.getState().captureDrawFrame()
    clock = 0.75
    video.play()
    clock = 2
    await finish()
    expect(shape(savedPieces()).map((p) => p.frozen)).toEqual([false, true, false])
    expect(savedPieces()[1].duration).toBeCloseTo(0.25)
  })
})

describe('take recording: what ends it', () => {
  async function playingTake() {
    const video = new FakeVideo(false, 1)
    setup(video)
    await toggleTake()
    clock = 2
    return video
  }

  async function expectSavedWith(kind: 'info' | 'error', message: string | RegExp) {
    await settle()
    expect(takeRunning()).toBe(false)
    expect(savedPieces().length).toBeGreaterThan(0)
    expect(toast).toHaveBeenCalledWith(kind, typeof message === 'string' ? message : expect.stringMatching(message))
  }

  it('a seek to an earlier frame while paused', async () => {
    const video = new FakeVideo(true, 2)
    setup(video)
    await toggleTake()
    clock = 1
    video.seek(2 - 1 / FPS)
    await expectSavedWith('info', /playhead/)
  })

  it('a seek two frames ahead while paused', async () => {
    const video = new FakeVideo(true, timeForFrame(60, FPS))
    setup(video)
    await toggleTake()
    clock = 1
    video.seek(timeForFrame(62, FPS))
    await expectSavedWith('info', /playhead/)
  })

  it('a seek while playing that is not the hold\'s snap', async () => {
    const video = await playingTake()
    video.seek(0.5)
    await expectSavedWith('info', /playhead/)
  })

  it('reverse beginning', async () => {
    await playingTake()
    useVideoStore.setState({ reverseRate: 1 })
    await expectSavedWith('info', /reverse/i)
  })

  it('shuttle beginning', async () => {
    await playingTake()
    useVideoStore.setState({ shuttleBaseRate: 1, playbackRate: 2 })
    await expectSavedWith('info', /speed/)
  })

  it('the playback speed changing', async () => {
    await playingTake()
    useVideoStore.getState().setPlaybackRate(0.5)
    await expectSavedWith('info', /speed/)
  })

  it('the video ending', async () => {
    const video = await playingTake()
    video.dispatchEvent(new Event('ended'))
    await expectSavedWith('info', /end/)
  })

  it('the 600 s limit', async () => {
    await playingTake()
    clock = 600
    await vi.advanceTimersByTimeAsync(600_000)
    await expectSavedWith('info', /10-minute/)
  })

  it('the microphone ending by itself', async () => {
    await playingTake()
    endedCallbacks[0]()
    await expectSavedWith('error', 'The microphone stopped: the take was saved up to there')
    expect(recorders[0].stop).toHaveBeenCalled()
  })

  it('the out point reached without looping (the player seeks to it and pauses)', async () => {
    const video = await playingTake()
    useVideoStore.setState({ outPoint: 3 })
    video.seek(3)
    video.pause()
    await expectSavedWith('info', /end/)
    expect(toast).toHaveBeenCalledTimes(1)
  })

  it('the out point reached without looping, pause first', async () => {
    const video = await playingTake()
    useVideoStore.setState({ outPoint: 3 })
    video.currentTime = 3
    video.pause()
    await expectSavedWith('info', /end/)
  })

  it('looping at the out point', async () => {
    const video = await playingTake()
    useVideoStore.setState({ outPoint: 3, inPoint: 0.5, isLooping: true })
    video.seek(0.5)
    await expectSavedWith('info', /end/)
  })
})

describe('take recording: nothing saved', () => {
  it('cancelTake saves nothing and clears the state', async () => {
    setup(new FakeVideo(false, 1))
    await toggleTake()
    clock = 2
    cancelTake()
    await settle()
    expect(takeRunning()).toBe(false)
    expect(useTakeRecording.getState().take).toBeNull()
    expect(recorders[0].cancel).toHaveBeenCalled()
    expect(addTake).not.toHaveBeenCalled()
  })

  function slowStop() {
    let release = () => {}
    setTakeRecorderFactory(async () => ({
      now: () => clock,
      stop: () => new Promise((resolve) => {
        release = () => resolve({ blob, mime: 'audio/webm' })
      }),
      cancel: vi.fn(),
    }) as unknown as TakeRecorder)
    return () => release()
  }

  it('a project loaded while the audio is collected gets nothing from the take', async () => {
    setup(new FakeVideo(false, 1))
    const release = slowStop()
    await toggleTake()
    clock = 2
    const ending = endTake()
    await vi.advanceTimersByTimeAsync(120)
    expect(takeRunning()).toBe(true)
    useVoiceStore.getState().replaceAll([])
    release()
    await ending
    expect(addTake).not.toHaveBeenCalled()
    expect(takeRunning()).toBe(false)
  })

  it('a video replaced while the audio is collected gets nothing from the take', async () => {
    setup(new FakeVideo(false, 1))
    const release = slowStop()
    await toggleTake()
    clock = 2
    const ending = endTake()
    await vi.advanceTimersByTimeAsync(120)
    useVideoStore.setState({ videoElement: new FakeVideo(true, 0) as unknown as HTMLVideoElement })
    release()
    await ending
    expect(addTake).not.toHaveBeenCalled()
    expect(takeRunning()).toBe(false)
  })

  it('a recorder that yields nothing: lost, state cleared', async () => {
    setup(new FakeVideo(false, 1))
    stopResult = null
    await toggleTake()
    clock = 2
    await finish()
    expect(toast).toHaveBeenCalledWith('error', 'The recording was lost: nothing saved')
    expect(takeRunning()).toBe(false)
    expect(addTake).not.toHaveBeenCalled()
  })

  it('under 0.3 s of audio is too short', async () => {
    setup(new FakeVideo(false, 1))
    await toggleTake()
    clock = 0.2
    await finish()
    expect(toast).toHaveBeenCalledWith('info', 'Take too short: nothing recorded')
    expect(addTake).not.toHaveBeenCalled()
    expect(takeRunning()).toBe(false)
  })
})

describe('take recording: review fixes', () => {
  it('during a take the player holds on annotation freezes only, not on older frozen voice', async () => {
    const clip = { id: 'v', startTime: 2, duration: 1.5, frozen: true, mime: 'audio/webm' } as VoiceClip
    setup(new FakeVideo(false, 1))
    expect(playerHolds([], [clip], FPS)).toHaveLength(1)
    await toggleTake()
    expect(playerHolds([], [clip], FPS)).toEqual([])
  })

  it('a video replaced while the take runs discards it with one toast', async () => {
    setup(new FakeVideo(false, 1))
    await toggleTake()
    clock = 2
    useVideoStore.setState({ videoElement: new FakeVideo(true, 0) as unknown as HTMLVideoElement })
    discardTake()
    await settle()
    expect(takeRunning()).toBe(false)
    expect(addTake).not.toHaveBeenCalled()
    expect(recorders[0].cancel).toHaveBeenCalled()
    expect(toast).toHaveBeenCalledTimes(1)
    expect(toast).toHaveBeenCalledWith('info', 'Take discarded: a new video or project was loaded')
  })

  it('a microphone that ends before the take has its recorder ends the take', async () => {
    setup(new FakeVideo(false, 1))
    const recorder = { now: () => clock, stop: vi.fn(async () => stopResult), cancel: vi.fn() }
    setTakeRecorderFactory(async (onEnded) => {
      onEnded()
      return recorder as unknown as TakeRecorder
    })
    await toggleTake()
    await settle()
    expect(recorder.stop).toHaveBeenCalled()
    expect(takeRunning()).toBe(false)
    expect(toast).toHaveBeenCalledWith('error', 'The microphone stopped: nothing recorded')
  })

  it('a save that throws says so and leaves no take running', async () => {
    setup(new FakeVideo(false, 1))
    addTake.mockImplementationOnce(() => {
      throw new Error('boom')
    })
    await toggleTake()
    clock = 2
    await expect(finish()).resolves.toBeUndefined()
    expect(toast).toHaveBeenCalledWith('error', 'The take could not be saved')
    expect(takeRunning()).toBe(false)
  })
})

describe('take recording: final review fixes', () => {
  const T = (k: number) => timeForFrame(k, FPS)

  it.each(['the take hears Play first', 'the player ends its hold first'])('Play during the player\'s hold ends the hold as a stop (%s)', async (order) => {
    const video = new FakeVideo(false, T(30))
    setup(video)
    const at = frameStart(45, FPS)
    useDrawingStore.setState({ annotations: [{ id: 'f', toolType: 'freeze', startTime: at, endTime: at + 2, layer: 0, freezeDuration: 2 }] as never })
    await toggleTake()
    clock = 0.5
    useVideoStore.getState().beginAutoHold(at)
    video.seek(T(45))
    video.pause()
    clock = 1
    if (order === 'the take hears Play first') {
      video.play()
      useVideoStore.getState().endAutoHold()
    } else {
      video.paused = false
      useVideoStore.getState().endAutoHold()
      video.dispatchEvent(new Event('play'))
    }
    clock = 2.5
    await finish()
    const pieces = savedPieces()
    expect(shape(pieces)).toEqual([
      { frozen: false, startTime: +T(30).toFixed(4), duration: 0.5 },
      { frozen: true, startTime: at, duration: 0.5 },
      { frozen: false, startTime: at, duration: 1.5 },
    ])
    expect(pieces[1].take!.hold).toBeCloseTo(0.5, 3)
    expect(pieces[2].take!.offset).toBeCloseTo(1, 6)
  })

  it('a step forward during the player\'s hold ends the hold as a stop and opens one on the next frame', async () => {
    const video = new FakeVideo(false, T(30))
    setup(video)
    await toggleTake()
    clock = 0.5
    useVideoStore.getState().beginAutoHold(T(45))
    video.seek(T(45))
    video.pause()
    clock = 1
    video.seek(T(46))
    expect(takeRunning()).toBe(true)
    clock = 2
    await finish()
    expect(toast).not.toHaveBeenCalled()
    const pieces = savedPieces()
    expect(shape(pieces)).toEqual([
      { frozen: false, startTime: +T(30).toFixed(4), duration: 0.5 },
      { frozen: true, startTime: +T(45).toFixed(4), duration: +(0.5 + 1 / FPS).toFixed(4) },
      { frozen: true, startTime: +T(46).toFixed(4), duration: +(1 - 1 / FPS).toFixed(4) },
    ])
    expect(pieces[1].take!.hold).toBeCloseTo(0.5, 6)
  })

  it('stops voice already sounding when the take starts', async () => {
    const { createObjectURL, revokeObjectURL } = URL
    URL.createObjectURL = vi.fn(() => 'blob:r1')
    URL.revokeObjectURL = vi.fn()
    const audio = { play: vi.fn(() => Promise.resolve()), pause: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn() }
    setVoicePlayerFactory(() => audio as unknown as HTMLAudioElement)
    setVoiceAudio('r1', new Blob(['r']))
    try {
      const onEnd = vi.fn()
      playVoiceClip({ id: 'r1', startTime: 0, duration: 2, frozen: false, mime: 'audio/webm' }, onEnd, 'play')
      setup(new FakeVideo(false, 1))
      await toggleTake()
      expect(takeRunning()).toBe(true)
      expect(audio.pause).toHaveBeenCalled()
      expect(onEnd).toHaveBeenCalledTimes(1)
    } finally {
      setVoicePlayerFactory(null)
      clearVoiceAudio()
      URL.createObjectURL = createObjectURL
      URL.revokeObjectURL = revokeObjectURL
    }
  })

  it('reads the end time at once but stops the recorder 120 ms later', async () => {
    setup(new FakeVideo(false, 1))
    await toggleTake()
    clock = 2
    const ending = toggleTake()
    clock = 2.12
    await vi.advanceTimersByTimeAsync(119)
    expect(recorders[0].stop).not.toHaveBeenCalled()
    expect(takeRunning()).toBe(true)
    await vi.advanceTimersByTimeAsync(1)
    await ending
    expect(recorders[0].stop).toHaveBeenCalledTimes(1)
    expect(shape(savedPieces())).toEqual([{ frozen: false, startTime: 1, duration: 2 }])
  })

  it('a recorder that never finishes stopping is lost after 5 s, state cleared', async () => {
    setup(new FakeVideo(false, 1))
    const cancel = vi.fn()
    setTakeRecorderFactory(async () => ({ now: () => clock, stop: () => new Promise(() => {}), cancel }) as unknown as TakeRecorder)
    await toggleTake()
    clock = 2
    const ending = toggleTake()
    await vi.advanceTimersByTimeAsync(120 + 4900)
    expect(takeRunning()).toBe(true)
    await vi.advanceTimersByTimeAsync(100)
    await ending
    expect(takeRunning()).toBe(false)
    expect(cancel).toHaveBeenCalled()
    expect(toast).toHaveBeenCalledWith('error', 'The recording was lost: nothing saved')
    expect(addTake).not.toHaveBeenCalled()
  })
})

describe('take recording: Play from a paused frame skips its hold', () => {
  const T = (k: number) => timeForFrame(k, FPS)
  const freezeOn = (k: number) => ({ id: `f${k}`, toolType: 'freeze', startTime: frameStart(k, FPS) + 0.00003, endTime: T(k) + 1, layer: 0, freezeDuration: 1.4 })

  /** The player's play handler as VideoPlayer wires it: the fired set gets takeResumeSkips' ids. */
  function wirePlay(video: FakeVideo, fired: Set<string>, holdResume = () => false) {
    video.addEventListener('play', () => takeResumeSkips(video.currentTime, FPS, holdResume()).forEach((id) => fired.add(id)))
  }

  it('L from a stop (a play event with no interceptPlay call) skips the paused frame\'s hold, not a later one', async () => {
    const video = new FakeVideo(true, T(105))
    setup(video)
    useDrawingStore.setState({ annotations: [freezeOn(105), freezeOn(113)] as never })
    const intercept = vi.fn(() => false)
    useVideoStore.setState({ isPlaying: false, interceptPlay: intercept })
    await toggleTake()
    expect(takeLogging()).toBe(true)
    const fired = new Set<string>()
    wirePlay(video, fired)
    useVideoStore.getState().shuttleForward()
    expect(video.paused).toBe(false)
    expect(intercept).not.toHaveBeenCalled()
    expect(useVideoStore.getState().shuttleBaseRate).toBeNull()
    expect(takeRunning()).toBe(true)
    const holds = playerHolds(useDrawingStore.getState().annotations, [], FPS)
    expect(crossedHold(holds, fired, T(105), T(107))).toBeUndefined()
    expect(crossedHold(holds, fired, T(105), T(114))?.id).toBe('hold-113')
    useVideoStore.setState({ interceptPlay: null })
  })

  it('marks nothing during the microphone wait, then marks once the take logs', async () => {
    const video = new FakeVideo(true, T(105))
    setup(video)
    window.electronAPI = { requestMicrophone: () => new Promise((r) => setTimeout(() => r(true), 500)) } as never
    const pending = toggleTake()
    expect(takeRunning()).toBe(true)
    expect(takeLogging()).toBe(false)
    const fired = new Set<string>()
    wirePlay(video, fired)
    video.play()
    expect(fired.size).toBe(0)
    video.pause()
    await vi.advanceTimersByTimeAsync(500)
    await pending
    expect(takeLogging()).toBe(true)
    video.play()
    expect([...fired]).toEqual(['hold-105'])
  })

  it('marks nothing on the player\'s own hold resume, nor once the take is ending', async () => {
    const video = new FakeVideo(true, T(105))
    setup(video)
    await toggleTake()
    const fired = new Set<string>()
    wirePlay(video, fired, () => true)
    video.play()
    expect(fired.size).toBe(0)
    const ending = toggleTake()
    expect(takeRunning()).toBe(true)
    expect(takeLogging()).toBe(false)
    expect(takeResumeSkips(T(105), FPS, false)).toEqual([])
    await finish(ending)
  })
})

describe('playerHolds cache', () => {
  const annotations = [{ id: 'f', toolType: 'freeze', startTime: 1, endTime: 2, layer: 0, freezeDuration: 1 }] as never as Parameters<typeof playerHolds>[0]
  const clips: VoiceClip[] = [{ id: 'v', startTime: 3, duration: 1, frozen: true, mime: 'audio/webm' }]

  it('returns the same array for unchanged inputs and a new one when any input changes', async () => {
    const first = playerHolds(annotations, clips, FPS)
    expect(first).toHaveLength(2)
    expect(playerHolds(annotations, clips, FPS)).toBe(first)
    const otherAnnotations = [...annotations]
    const byAnnotations = playerHolds(otherAnnotations, clips, FPS)
    expect(byAnnotations).not.toBe(first)
    expect(byAnnotations).toEqual(first)
    const byClips = playerHolds(otherAnnotations, [...clips], FPS)
    expect(byClips).not.toBe(byAnnotations)
    const settled = playerHolds(annotations, clips, FPS)
    expect(playerHolds(annotations, clips, FPS)).toBe(settled)
    const byFps = playerHolds(annotations, clips, 25)
    expect(byFps).not.toBe(settled)
    const again = playerHolds(annotations, clips, FPS)
    setup(new FakeVideo(false, 1))
    await toggleTake()
    const taking = playerHolds(annotations, clips, FPS)
    expect(taking).not.toBe(again)
    expect(taking).toHaveLength(1)
    expect(playerHolds(annotations, clips, FPS)).toBe(taking)
  })
})
