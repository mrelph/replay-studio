import { beforeEach, expect, it } from 'vitest'
import { useWorkspaceStore } from './workspaceStore'

const initial = useWorkspaceStore.getInitialState()
beforeEach(() => useWorkspaceStore.setState(initial))
it('keeps the last inspector and timeline layout per workspace and resets only the current one', () => {
  const { adjust, switchTo, reset } = initial
  adjust({ panel: null, width: 999, filmstrip: true })
  switchTo('Teach')
  adjust({ width: 105, height: 154, collapsed: true })
  expect(useWorkspaceStore.getState().layouts.Teach).toMatchObject({ width: 300, panel: 'graphics', height: 154 })
  reset()
  expect(useWorkspaceStore.getState().layouts.Teach).toEqual(initial.layouts.Teach)
  expect(useWorkspaceStore.getState().layouts.Review).toMatchObject({ panel: null, width: 560, filmstrip: true })
})
it('allows the same tool to be pinned and unpinned across workspaces', () => {
  initial.favorite('arrow')
  initial.switchTo('Produce')
  initial.favorite('ring')
  expect(useWorkspaceStore.getState().favorites).toEqual(['arrow','ring'])
  initial.favorite('arrow')
  expect(useWorkspaceStore.getState().favorites).toEqual(['ring'])
})
