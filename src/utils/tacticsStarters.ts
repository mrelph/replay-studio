import type { TacticsTemplate } from './tactics'

export const TACTICS_STARTERS: readonly TacticsTemplate[] = [
  {
    output: 'recommended',
    play: {
      name: 'Breakout support', duration: 4, ghosts: true,
      actual: { players: [], lanes: [] },
      recommended: {
        players: [
          { id: 'carrier', label: 'D', keys: [{ time: 0, x: 0.25, y: 0.72 }, { time: 0.6, x: 0.42, y: 0.63 }] },
          {
            id: 'outlet', label: 'C', keys: [{ time: 0, x: 0.7, y: 0.7 }, { time: 0.55, x: 0.64, y: 0.47 }, { time: 1, x: 0.54, y: 0.25 }],
            highlight: { style: 'pulse', start: 0.25, end: 0.85 },
          },
        ],
        lanes: [
          { id: 'outlet-pass', kind: 'pass', from: { x: 0.32, y: 0.69 }, to: { x: 0.63, y: 0.49 }, timing: { start: 0.28, end: 0.55 } },
          { id: 'up-ice', kind: 'arrow', from: { x: 0.63, y: 0.45 }, to: { x: 0.54, y: 0.24 }, timing: { start: 0.58, end: 0.94 } },
        ],
        zones: [{ id: 'support-ice', label: 'Support ice', from: { x: 0.45, y: 0.24 }, to: { x: 0.77, y: 0.55 }, timing: { start: 0.08, end: 0.69 } }],
      },
    },
  },
  {
    output: 'comparison',
    play: {
      name: 'Pressure and cover', duration: 4, ghosts: true,
      actual: {
        players: [
          { id: 'first', label: 'F1', keys: [{ time: 0, x: 0.41, y: 0.65 }, { time: 0.7, x: 0.23, y: 0.44 }] },
          { id: 'second', label: 'F2', keys: [{ time: 0, x: 0.64, y: 0.66 }, { time: 0.7, x: 0.35, y: 0.52 }] },
        ],
        lanes: [],
      },
      recommended: {
        players: [
          { id: 'first', label: 'F1', keys: [{ time: 0, x: 0.41, y: 0.65 }, { time: 0.7, x: 0.23, y: 0.44 }] },
          {
            id: 'second', label: 'F2', keys: [{ time: 0, x: 0.64, y: 0.66 }, { time: 0.85, x: 0.52, y: 0.46 }],
            highlight: { style: 'ring', start: 0.47, end: 1 },
          },
        ],
        lanes: [{ id: 'force-wide', kind: 'pressure', from: { x: 0.4, y: 0.64 }, to: { x: 0.23, y: 0.43 }, timing: { start: 0.15, end: 0.65 } }],
        zones: [{ id: 'middle', label: 'Cover middle', from: { x: 0.41, y: 0.29 }, to: { x: 0.66, y: 0.54 }, timing: { start: 0.37, end: 1 } }],
      },
    },
  },
]
