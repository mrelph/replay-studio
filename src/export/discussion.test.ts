import { it, expect } from 'vitest'
import { discussionBoundary } from './discussion'

it('stops at a marked boundary once even on delayed frames and re-arms on replay', () => {
  const starts = [0,4,6,8]
  const flags = [false,true,false,false]
  const next = (from:number, to:number) => discussionBoundary(starts,from,to,flags)
  expect(next(3.95,4.01)).toBe(-1)
  expect(next(5.94,6.05)).toBe(2)
  expect(next(6,6.15)).toBe(-1)
  expect(next(4,6.5)).toBe(2)
})
