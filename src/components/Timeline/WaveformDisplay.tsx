import { useRef, useEffect, useMemo } from 'react'
import { useWaveformStore } from '@/stores/waveformStore'
import type { TimelineViewport } from '@/utils/timelineViewport'

interface WaveformDisplayProps {
  width: number
  height: number
  viewport: TimelineViewport
  duration: number
}

export default function WaveformDisplay({ width, height, viewport, duration }: WaveformDisplayProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const amplitudes = useWaveformStore((s) => s.amplitudes)
  const secondsPerPeak = useWaveformStore((s) => s.secondsPerPeak)
  const maxAmp = useMemo(() => amplitudes?.reduce((max, peak) => Math.max(max, peak), 0) ?? 0, [amplitudes])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !amplitudes || secondsPerPeak <= 0 || width <= 0 || height <= 0 || duration <= 0) return

    const ctx = canvas.getContext('2d')
    if (!ctx) return

    const dpr = window.devicePixelRatio || 1
    canvas.width = width * dpr
    canvas.height = height * dpr
    ctx.scale(dpr, dpr)

    ctx.clearRect(0, 0, width, height)

    if (maxAmp === 0) return

    const midY = height / 2

    ctx.fillStyle = 'rgba(99, 102, 241, 0.27)'

    for (let x = 0; x < width; x++) {
      const first = Math.max(0, Math.floor((viewport.start + viewport.span * (x / width)) / secondsPerPeak))
      const last = Math.min(amplitudes.length, Math.ceil((viewport.start + viewport.span * ((x + 1) / width)) / secondsPerPeak))
      let peak = 0
      for (let bin = first; bin < last; bin++) peak = Math.max(peak, amplitudes[bin])
      const barHeight = (peak / maxAmp) * midY * 0.9
      ctx.fillRect(x, midY - barHeight, 1, barHeight * 2)
    }
  }, [amplitudes, maxAmp, secondsPerPeak, width, height, viewport, duration])

  if (!amplitudes) return null

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="absolute inset-0 z-0 pointer-events-none"
      style={{ width, height }}
    />
  )
}
