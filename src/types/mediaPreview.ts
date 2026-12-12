export type MediaWaveformResult = {
  peaks: Float32Array | null
  secondsPerPeak: number
} | { error: string }

export type PlaybackProxyResult = { proxyId: string } | { error: string }
