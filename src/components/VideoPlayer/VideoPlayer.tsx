import { useCameraStore } from '@/stores/cameraStore'
import { cameraAt } from '@/utils/camera'
import { useRef, useEffect, useState, useCallback } from 'react'
import { useVideoStore } from '@/stores/videoStore'
import { useDrawingStore } from '@/stores/drawingStore'
import VideoControls from './VideoControls'
import { toast } from '@/components/ui'
import { formatTimecode, frameIndexAt, snapToFrame } from '@/utils/frames'
import { MAX_PAUSE_DRIFT_SECONDS, autoFreezeOwnsFrame, frameHasDrawings, recordedHold, setFrameFreeze } from '@/utils/freezeMarkers'
import { previewHoldFor } from '@/utils/holdPreview'
import { useSpeedPlayback } from '@/hooks/useSpeedPlayback'
import { useVoiceStore } from '@/stores/voiceStore'
import { DUCK_GAIN } from '@/utils/voiceClips'
import { advanceVoice, createFrameLoop, createPlayingVoiceDuck, crossedHold, hasHoldAhead, hasVoiceAhead, holdIdAt, playVoiceClip, stopVoice, takeCarryPosition, takeHoldSeconds, takeSuccessor, voiceOnFrame, voicesAfterHold, type EffectiveHold } from '@/voice/voicePlayback'
import type { VoiceClip } from '@/types/voice'
import { playerHolds, takeLogging, takeResumeSkips, takeRunning } from '@/voice/takeRecording'

interface VideoPlayerProps {
  children?: React.ReactNode
  src: string
  onVideoRef?: (video: HTMLVideoElement | null) => void
}

export default function VideoPlayer({ src, onVideoRef, children }: VideoPlayerProps) {
  const cameraRef = useRef<HTMLDivElement>(null)
  const keys = useCameraStore(s => s.keys)
  const framing = useCameraStore(s => s.preview)
  const videoRef = useRef<HTMLVideoElement>(null)
  const [videoError, setVideoError] = useState<string | null>(null)
  const containerRef = useRef<HTMLDivElement>(null)

  const {
    isPlaying,
    videoElement,
    setIsPlaying,
    setCurrentTime,
    setDuration,
    setVideoElement,
  } = useVideoStore()

  // Freeze frame tracking: which freeze annotations have fired this playback session
  const triggeredFreezesRef = useRef<Set<string>>(new Set())
  const freezeTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const lastTimeRef = useRef<number>(0)
  // True only while a freeze-triggered video.pause() is in flight, so the
  // 'pause' event handler can tell that apart from a user-initiated pause.
  const isFreezePauseRef = useRef(false)
  // True while the freeze logic's own snap-to-frame seek is in flight, so
  // 'seeking' doesn't treat it as a user seek (which cancels the resume timer).
  const isFreezeSeekRef = useRef(false)
  // Stops the voice of the hold in progress, if it has one.
  const holdVoiceStopRef = useRef<(() => void) | null>(null)
  // The hold in progress: playing clips waiting on its frame start when playback goes on from it.
  const heldRef = useRef<EffectiveHold | null>(null)
  // A playing clip started because playback began on its frame; the next ticks must not start it again.
  const playStartRef = useRef<VoiceClip | null>(null)
  // Playing clips starting at or before this time have been dealt with; timeupdate and the frame check share it, so a clip starts once.
  const voiceCursorRef = useRef(0)
  // True while a hold's own auto-resume video.play() is in flight.
  const isFreezeResumeRef = useRef(false)

  // Reset triggered freezes when user seeks or pauses
  const resetFreezes = useCallback(() => {
    stopVoice()
    playStartRef.current = null
    heldRef.current = null
    triggeredFreezesRef.current.clear()
    lastTimeRef.current = 0
    voiceCursorRef.current = 0
    useVideoStore.getState().clearAutoHold()
    if (freezeTimeoutRef.current) {
      clearTimeout(freezeTimeoutRef.current)
      freezeTimeoutRef.current = null
    }
  }, [])

  // Initialize video element in store
  useEffect(() => {
    if (videoRef.current) {
      setVideoElement(videoRef.current)
      onVideoRef?.(videoRef.current)
    }
    return () => {
      setVideoElement(null)
      onVideoRef?.(null)
      resetFreezes()
    }
  }, [setVideoElement, onVideoRef, resetFreezes])

  // Handle video events
  useEffect(() => {
    const video = videoRef.current
    if (!video) return

    const handleLoadedMetadata = () => {
      // Keep the element's actual bounds equal to the picture for Fabric.
      // cqh refers to the available area above the transport controls.
      const stage = cameraRef.current?.parentElement
      if (stage && video.videoHeight) stage.style.width = `min(100%, ${100 * video.videoWidth / video.videoHeight}cqh)`
      setDuration(video.duration)
    }

    // While any playing clip is heard the game sound is lowered; the store's volume is left alone.
    const duck = createPlayingVoiceDuck(
      video,
      () => useVideoStore.getState().volume,
      () => DUCK_GAIN[useVoiceStore.getState().duck],
    )
    // A take records over the voice already there: none of it sounds while one runs.
    const startPlayingVoice = (clip: VoiceClip) => {
      if (!takeRunning()) duck.play(clip)
    }
    const startVoiceOnFrame = () => {
      const { reverseRate, shuttleBaseRate, fps } = useVideoStore.getState()
      if (reverseRate > 0 || shuttleBaseRate !== null) return
      const { clips } = useVoiceStore.getState()
      const holds = playerHolds(useDrawingStore.getState().annotations, clips, fps)
      const clip = voiceOnFrame(clips, video.currentTime, fps, holds, triggeredFreezesRef.current)
      if (!clip || playStartRef.current?.id === clip.id) return
      playStartRef.current = clip
      startPlayingVoice(clip)
    }
    // Playback goes on from a hold: the playing clips that waited on its frame start now, and the cursor moves past them.
    const startHeldVoices = (hold: EffectiveHold) => {
      const { reverseRate, shuttleBaseRate, fps } = useVideoStore.getState()
      if (reverseRate > 0 || shuttleBaseRate !== null) return
      for (const clip of voicesAfterHold(useVoiceStore.getState().clips, hold, fps)) {
        voiceCursorRef.current = Math.max(voiceCursorRef.current, clip.startTime)
        if (playStartRef.current?.id === clip.id) continue
        startPlayingVoice(clip)
      }
    }
    // Starts the playing clips between the voice cursor and `end`, then moves the cursor there. At a hold, clips waiting on it are left for after it.
    const startVoicesThrough = (clips: VoiceClip[], end: number, atHold: boolean) => {
      const { fps } = useVideoStore.getState()
      const advance = advanceVoice(clips, voiceCursorRef.current, end, playStartRef.current, atHold ? fps : undefined)
      voiceCursorRef.current = advance.cursor
      if (advance.clearSkip) playStartRef.current = null
      advance.start.forEach((clip) => startPlayingVoice(clip))
    }
    const forwardPlayback = () => {
      const { reverseRate, shuttleBaseRate } = useVideoStore.getState()
      return !video.paused && reverseRate === 0 && shuttleBaseRate === null
    }
    // timeupdate comes about 4 times a second; while a playing clip or a hold lies ahead, the frame check runs on every frame.
    const watched = () => {
      const { clips } = useVoiceStore.getState()
      if (hasVoiceAhead(clips, voiceCursorRef.current)) return true
      const holds = playerHolds(useDrawingStore.getState().annotations, clips, useVideoStore.getState().fps)
      return hasHoldAhead(holds, triggeredFreezesRef.current, lastTimeRef.current)
    }
    const voiceFrames = createFrameLoop(video, () => {
      if (!forwardPlayback()) return false
      // The out point is timeupdate's to enforce.
      const { outPoint } = useVideoStore.getState()
      if (outPoint !== null && video.currentTime >= outPoint) return false
      fireCrossedHold()
      return forwardPlayback() && watched()
    })
    const watchVoiceFrames = () => {
      if (!voiceFrames.running && forwardPlayback() && watched()) voiceFrames.start()
    }
    const stopHoldVoice = () => {
      holdVoiceStopRef.current?.()
      holdVoiceStopRef.current = null
    }
    // Playback goes on from the hold: a take piece's voice carries on into its contiguous next piece, any other is cut.
    const endHoldVoice = (hold: EffectiveHold | null) => {
      const { clips } = useVoiceStore.getState()
      const voice = hold?.voiceId ? clips.find((c) => c.id === hold.voiceId) : undefined
      if (voice && takeSuccessor(clips, voice)) holdVoiceStopRef.current = null
      else stopHoldVoice()
    }

    // Holds the video on a freeze's frame, then resumes once its time is up.
    const startHold = (hold: EffectiveHold) => {
      if (!video.paused) isFreezePauseRef.current = true
      useVideoStore.getState().beginAutoHold(hold.time)
      if (video.currentTime !== hold.time) {
        isFreezeSeekRef.current = true
        video.currentTime = hold.time
      }
      if (!video.paused) video.pause()
      heldRef.current = hold
      const voice = hold.voiceId ? useVoiceStore.getState().clips.find((c) => c.id === hold.voiceId) : undefined
      // A take piece carrying on a sounding source holds for what is left of it, so picture and sound stay in step.
      let seconds = hold.seconds
      if (voice && !takeRunning()) {
        if (voice.take) seconds = takeHoldSeconds(hold.seconds, voice.take.offset, takeCarryPosition(voice))
        // onEnd can run before the stop function is returned, when there is no audio to play.
        let stop: (() => void) | null = null
        let ended = false
        const onEnd = () => {
          ended = true
          if (stop && holdVoiceStopRef.current === stop) holdVoiceStopRef.current = null
        }
        // A take piece's voice may carry on over the moving video after the hold: it ducks the game sound like a playing clip.
        stop = voice.take ? duck.play(voice, 'hold', onEnd) : playVoiceClip(voice, onEnd, 'hold')
        if (!ended) holdVoiceStopRef.current = stop
      }
      freezeTimeoutRef.current = setTimeout(() => {
        freezeTimeoutRef.current = null
        useVideoStore.getState().endAutoHold()
        // Don't auto-resume past the out point; respect looping instead.
        const { outPoint, isLooping, inPoint } = useVideoStore.getState()
        if (outPoint !== null && video.currentTime >= outPoint) {
          if (isLooping) {
            video.currentTime = inPoint ?? 0
            video.play()
          }
          return
        }
        isFreezeResumeRef.current = true
        // A resume that fails or never fires 'play' must not make the next user Play skip the frame's voice.
        Promise.resolve(video.play()).catch(() => {}).finally(() => {
          isFreezeResumeRef.current = false
        })
      }, seconds * 1000)
    }

    // Freeze frame logic: the earliest hold crossed since the last timeupdate fires. timeupdate and the frame check share it, so a hold fires once.
    const fireCrossedHold = () => {
      const curTime = video.currentTime
      const { clips } = useVoiceStore.getState()
      const { reverseRate, shuttleBaseRate, fps } = useVideoStore.getState()
      const fired = crossedHold(playerHolds(useDrawingStore.getState().annotations, clips, fps), triggeredFreezesRef.current, lastTimeRef.current, curTime)
      if (fired) triggeredFreezesRef.current.add(fired.id)
      // A clip past the hold starts after it, when playback crosses it again.
      if (reverseRate === 0 && shuttleBaseRate === null) startVoicesThrough(clips, fired?.time ?? curTime, fired !== undefined)
      // After the clip: both sound, as in the export.
      if (fired) startHold(fired)
    }

    const handleTimeUpdate = () => {
      const { inPoint, outPoint, isLooping } = useVideoStore.getState()

      // Enforce out point: when playback reaches the out point, loop or pause
      if (outPoint !== null && video.currentTime >= outPoint) {
        if (isLooping) {
          video.currentTime = inPoint ?? 0
        } else {
          video.currentTime = outPoint
          video.pause()
        }
      }

      setCurrentTime(video.currentTime)

      if (!video.paused) fireCrossedHold()
      lastTimeRef.current = video.currentTime
      // Never back: a clip the frame check started must not start again.
      voiceCursorRef.current = Math.max(voiceCursorRef.current, video.currentTime)
      watchVoiceFrames()
    }

    // Enforce looping when no out point is set — loop from start on video end
    const handleEnding = () => {
      const { isLooping, inPoint } = useVideoStore.getState()
      if (isLooping) {
        video.currentTime = inPoint ?? 0
        video.play()
      }
    }

    // Reset freeze tracking on seek. Start crossing-detection from the seek
    // target, not 0 — otherwise the first timeupdate after a seek "crosses"
    // every earlier freeze and yanks playback back to it.
    const handleSeeking = () => {
      if (isFreezeSeekRef.current) {
        isFreezeSeekRef.current = false
        return
      }
      // The element has already moved; the last timeupdate is where the recording stopped.
      useVideoStore.getState().endSlowRecording(lastTimeRef.current)
      voiceFrames.stop()
      resetFreezes()
      lastTimeRef.current = video.currentTime
      voiceCursorRef.current = video.currentTime
      // Seeking while playing (an out-point loop too) lands like a new start.
      if (!video.paused) startVoiceOnFrame()
      watchVoiceFrames()
      // Stepping a few frames while timing a freeze picks the exact frame;
      // seeking away means the coach moved on.
      const { freezeTiming: timing, pendingPreview, fps } = useVideoStore.getState()
      if (timing && Math.abs(video.currentTime - timing.time) > MAX_PAUSE_DRIFT_SECONDS) {
        useVideoStore.getState().cancelFreezeTiming()
        toast('info', 'Freeze cancelled: the playhead moved')
      } else if (timing) {
        useVideoStore.getState().noteFreezeFrame(video.currentTime)
      }
      if (pendingPreview !== null && frameIndexAt(video.currentTime, fps) !== frameIndexAt(pendingPreview, fps)) {
        useVideoStore.getState().setPendingPreview(null)
      }
    }

    // The first Play after drawing holds the frame for its freeze, revealing
    // the drawings in order, then plays on: what the export will show.
    const interceptPlay = () => {
      // During a take, Play resumes at once (handlePlay skips the frame's hold).
      if (!video.paused || takeLogging()) return false
      const { pendingPreview, fps } = useVideoStore.getState()
      const freeze = previewHoldFor(useDrawingStore.getState().annotations, useVoiceStore.getState().clips, pendingPreview, video.currentTime, fps)
      if (!freeze) return false
      useVideoStore.getState().setPendingPreview(null)
      // The frame's hold is calculated from its drawings; nothing to record.
      useVideoStore.getState().cancelFreezeTiming()
      triggeredFreezesRef.current.add(freeze.id)
      startHold(freeze)
      return true
    }

    const handlePlay = () => {
      setIsPlaying(true)
      useVideoStore.getState().setPendingPreview(null)
      const held = heldRef.current
      heldRef.current = null
      const resumed = isFreezeResumeRef.current
      isFreezeResumeRef.current = false
      // Every route to playback ends here, after any seek queued before it: during a take, the frame playback starts from does not hold.
      for (const id of takeResumeSkips(video.currentTime, useVideoStore.getState().fps, resumed)) triggeredFreezesRef.current.add(id)
      // Going on from a hold (its own resume, or Play during it) starts the clips that waited on its frame.
      if (held && (resumed || freezeTimeoutRef.current)) startHeldVoices(held)
      else if (!resumed) startVoiceOnFrame()
      watchVoiceFrames()
      if (freezeTimeoutRef.current) {
        // Play during a hold cuts it short and plays on, as a pause during
        // a hold stops it.
        clearTimeout(freezeTimeoutRef.current)
        freezeTimeoutRef.current = null
        useVideoStore.getState().endAutoHold()
        endHoldVoice(held)
      }
      const timing = useVideoStore.getState().freezeTiming
      if (!timing) return
      useVideoStore.getState().cancelFreezeTiming()
      // video.currentTime has already moved on by now; record on the frame
      // the pause was resumed from.
      const { fps } = useVideoStore.getState()
      const time = snapToFrame(timing.resumeTime, fps)
      // A drawn-on frame's freeze is calculated or typed, not timed: leave it alone.
      if (autoFreezeOwnsFrame(useDrawingStore.getState().annotations, time, fps)) {
        toast('info', "This frame's freeze is set from its drawings")
        return
      }
      const hold = recordedHold(timing.time, time, (performance.now() - timing.at) / 1000)
      if (!hold.record) {
        if (hold.reason === 'too-short') toast('info', 'Freeze too short: nothing recorded')
        return
      }
      const id = setFrameFreeze(time, hold.seconds, fps, { auto: false })
      if (!id) return
      // Drawings already on the frame (a 1.7.0 project) reveal in order in the new hold.
      if (frameHasDrawings(useDrawingStore.getState().annotations, time, fps)) useDrawingStore.getState().syncFrames([time])
      // Playback is resuming from this very frame; the coach already held it
      // live, so don't let the new freeze fire again right now.
      triggeredFreezesRef.current.add(holdIdAt(time, fps))
      const stamp = formatTimecode(time, fps)
      toast('success', hold.capped ? `Freeze recorded at ${stamp} (capped at ${hold.seconds}s)` : `${hold.seconds}s freeze recorded at ${stamp}`)
    }
    const handlePause = () => {
      setIsPlaying(false)
      voiceFrames.stop()
      const freezePause = isFreezePauseRef.current
      if (isFreezePauseRef.current) {
        // This pause was triggered by the freeze-frame logic itself — leave
        // the pending resume timer alone.
        isFreezePauseRef.current = false
      } else if (freezeTimeoutRef.current) {
        // A real user/manual pause during a freeze hold — cancel the
        // scheduled auto-resume so playback stays paused.
        clearTimeout(freezeTimeoutRef.current)
        freezeTimeoutRef.current = null
        useVideoStore.getState().clearAutoHold()
      }
      if (!freezePause) {
        useVideoStore.getState().endSlowRecording()
        stopVoice()
        playStartRef.current = null
        heldRef.current = null
      }
    }
    const handleEnded = () => {
      handleEnding()
      if (!useVideoStore.getState().isLooping) {
        setIsPlaying(false)
      }
    }
    const handleError = (e: Event) => {
      const video = e.target as HTMLVideoElement
      const errorMsg = `Video error: ${video.error?.message || 'Unknown'} (code: ${video.error?.code})`
      console.error(errorMsg)
      setVideoError(errorMsg)
    }
    const handleCanPlay = () => {
      setVideoError(null)
    }
    const handleEmptied = () => voiceFrames.stop()

    video.addEventListener('loadedmetadata', handleLoadedMetadata)
    video.addEventListener('timeupdate', handleTimeUpdate)
    video.addEventListener('play', handlePlay)
    video.addEventListener('pause', handlePause)
    video.addEventListener('ended', handleEnded)
    video.addEventListener('error', handleError)
    video.addEventListener('canplay', handleCanPlay)
    video.addEventListener('seeking', handleSeeking)
    video.addEventListener('emptied', handleEmptied)
    useVideoStore.getState().setInterceptPlay(interceptPlay)
    // Pressing Freeze while an existing freeze is playing out takes it over:
    // stop the auto-resume so the coach's own timing replaces its length.
    // Starting a drawing clears the hold, which stops the auto-resume too.
    const unsubscribeFreeze = useVideoStore.subscribe((state, prev) => {
      const takenOver = state.freezeTiming && !prev.freezeTiming
      const holdCleared = prev.autoHold && !state.autoHold
      if ((takenOver || holdCleared) && freezeTimeoutRef.current) {
        clearTimeout(freezeTimeoutRef.current)
        freezeTimeoutRef.current = null
        useVideoStore.getState().clearAutoHold()
        stopHoldVoice()
        heldRef.current = null
      }
      const shuttleBegan = state.shuttleBaseRate !== null && prev.shuttleBaseRate === null
      if ((state.reverseRate > 0 && prev.reverseRate === 0) || shuttleBegan) {
        voiceFrames.stop()
        stopVoice()
      }
      // setVolume has just written the plain value to the element.
      if (state.volume !== prev.volume) duck.volumeChanged()
    })

    return () => {
      video.removeEventListener('loadedmetadata', handleLoadedMetadata)
      video.removeEventListener('timeupdate', handleTimeUpdate)
      video.removeEventListener('play', handlePlay)
      video.removeEventListener('pause', handlePause)
      video.removeEventListener('ended', handleEnded)
      video.removeEventListener('error', handleError)
      video.removeEventListener('canplay', handleCanPlay)
      video.removeEventListener('seeking', handleSeeking)
      video.removeEventListener('emptied', handleEmptied)
      useVideoStore.getState().setInterceptPlay(null)
      unsubscribeFreeze()
      voiceFrames.stop()
    }
  }, [setCurrentTime, setDuration, setIsPlaying, resetFreezes])

  useSpeedPlayback(videoElement)

  useEffect(() => {
    const video = videoRef.current
    const surface = cameraRef.current
    if (!video || !surface || (!keys.length && !framing)) return
    let request = 0
    const paint = (time: number) => {
      const { x, y, zoom } = framing ?? cameraAt(keys, time)
      surface.style.transform = `translate(${(0.5 - x * zoom) * 100}%, ${(0.5 - y * zoom) * 100}%) scale(${zoom})`
    }
    const tick: VideoFrameRequestCallback = (_, metadata) => {
      paint(metadata.mediaTime)
      request = video.requestVideoFrameCallback(tick)
    }
    const repaint = () => paint(video.currentTime)
    repaint()
    request = video.requestVideoFrameCallback(tick)
    video.addEventListener('seeked', repaint)
    return () => {
      video.cancelVideoFrameCallback(request)
      video.removeEventListener('seeked', repaint)
      surface.style.transform = ''
    }
  }, [keys, framing])

  return (
    <div ref={containerRef} className="flex flex-col h-full w-full overflow-hidden">
      <div className="flex-1 min-h-0 relative flex items-center justify-center bg-black overflow-hidden [container-type:size]">
        {videoError && (
          <div className="absolute top-4 left-4 right-4 bg-error/90 text-white p-3 rounded-lg z-10">
            <p className="font-bold">Error loading video</p>
            <p className="text-sm">{videoError}</p>
          </div>
        )}
        <div data-camera-stage className="relative overflow-hidden min-w-0">
          <div ref={cameraRef} className="relative origin-top-left">
            <video
              ref={videoRef}
              // CORS mode keeps canvases that draw this video readable (audience
              // stream, magnifier, trackers). local-video:// is a standard scheme
              // that answers with access-control-allow-origin: *.
              crossOrigin="anonymous"
              src={src}
              className="block w-full h-auto"
              onClick={() => {
                const video = videoRef.current
                if (video) {
                  if (isPlaying) video.pause()
                  else useVideoStore.getState().play()
                }
              }}
            />
            {children}
          </div>
        </div>
      </div>
      <div className="shrink-0 relative z-50">
        <VideoControls />
      </div>
    </div>
  )
}
