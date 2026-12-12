import { create } from 'zustand'
import { ProductionPaused, renderProduction, type ProductionResult, type OutputMode } from '@/export/production'
import { reconnectProduction, snapshotProduction, validProductionPlan } from '@/export/productionRecovery'
import type { ProductionPlan } from '@/types/production'

export interface Job {
  id: string
  order: number
  plan: ProductionPlan
  target: OutputMode
  status: 'queued' | 'rendering' | 'interrupted' | 'ready' | 'cancelled' | 'failed'
  percent: number
  detail: string
  result?: ProductionResult
}

interface ProductionState {
  jobs: Job[]
  playing?: string
  storageError?: string
  queue: (plan: ProductionPlan, target: OutputMode) => void
  cancel: (id: string) => void
  retry: (id: string) => void
  dismiss: (id: string) => void
  play: (id?: string) => void
}

interface StoredJob {
  version: 1
  order: number
  plan: ProductionPlan
  target: Exclude<OutputMode, 'preview'>
  status: 'pending' | 'failed'
  detail?: string
}

const storagePrefix = 'replay-export-queue-v1:'
const interruptedDetail = 'Interrupted. Resume to check sources and restart this export.'
const storageWriteError = 'Could not save the export queue. Recent changes may be missing after restart.'
export const pending = (job: Job) => job.status === 'queued' || job.status === 'rendering'

function restoreQueue(getStorage: () => Storage): Pick<ProductionState, 'jobs' | 'storageError'> {
  const jobs: Job[] = []
  let damaged = false
  try {
    const storage = getStorage()
    for (let index = 0; index < storage.length; index++) {
      const key = storage.key(index)
      if (!key?.startsWith(storagePrefix)) continue
      try {
        const data: Partial<StoredJob> | null = JSON.parse(storage.getItem(key) ?? 'null')
        const id = key.slice(storagePrefix.length)
        if (!id || data?.version !== 1 || typeof data.order !== 'number' || !Number.isSafeInteger(data.order)
          || (data.target !== 'folder' && data.target !== 'dialog')
          || (data.status !== 'pending' && data.status !== 'failed') || !validProductionPlan(data.plan)) {
          damaged = true
          continue
        }
        const failed = data.status === 'failed'
        jobs.push({
          id, order: data.order, plan: data.plan, target: data.target, percent: 0,
          status: failed ? 'failed' : 'interrupted',
          detail: failed && typeof data.detail === 'string' ? data.detail : interruptedDetail,
        })
      } catch {
        damaged = true
      }
    }
  } catch {
    return {jobs, storageError: 'Could not read the saved export queue.'}
  }
  jobs.sort((first, second) => first.order - second.order)
  return {jobs, storageError: damaged ? 'Some saved exports could not be read.' : undefined}
}

export function createProductionStore(getStorage: () => Storage = () => localStorage) {
  return create<ProductionState>((set, get) => {
    const restored = restoreQueue(getStorage)
    let order = Math.max(Date.now(), restored.jobs[restored.jobs.length - 1]?.order ?? 0)
    let running: AbortController | undefined
    let leaving = false
    const retries = new Set<string>()

    function persist(job: Job) {
      if (job.target === 'preview') return
      try {
        const storage = getStorage()
        const key = storagePrefix + job.id
        if (pending(job) || job.status === 'failed') {
          const record: StoredJob = {
            version: 1, order: job.order, plan: job.plan, target: job.target,
            status: job.status === 'failed' ? 'failed' : 'pending',
            detail: job.status === 'failed' ? job.detail : undefined,
          }
          storage.setItem(key, JSON.stringify(record))
        } else {
          storage.removeItem(key)
        }
      } catch {
        set({storageError: storageWriteError})
      }
    }

    function update(id: string, patch: Partial<Job>, save = false) {
      const job = get().jobs.find(job => job.id === id)
      if (!job) return
      const next = {...job, ...patch}
      if (save) persist(next)
      set(state => ({jobs: state.jobs.map(job => job.id === id ? next : job)}))
    }

    async function drain() {
      if (running || leaving) return
      const job = get().jobs.find(job => job.status === 'queued')
      if (!job) return
      const controller = new AbortController()
      running = controller
      const reconnect = retries.delete(job.id)
      update(job.id, {status: 'rendering', detail: reconnect ? 'Checking sources…' : 'Preparing'})
      try {
        const plan = reconnect ? await reconnectProduction(job.plan, controller.signal) : job.plan
        controller.signal.throwIfAborted()
        const result = await renderProduction(plan, job.target, controller.signal, (value, detail) => {
          if (!controller.signal.aborted) update(job.id, {percent: Math.round(value), detail})
        })
        const detail = result.previewId ? 'Ready to present' : 'Saved ' + result.path.split(/[\\/]/).pop()
        update(job.id, {status: 'ready', percent: 100, result, detail}, true)
        if (result.previewId && !get().playing) set({playing: job.id})
      } catch (error) {
        if (error instanceof ProductionPaused) {
          leaving = true
          if (job.target === 'preview') update(job.id, {status: 'cancelled', detail: 'Cancelled'})
          else update(job.id, {status: 'interrupted', detail: interruptedDetail})
          return
        }
        const cancelled = controller.signal.aborted || (error instanceof Error && error.name === 'AbortError')
        const detail = cancelled ? 'Cancelled' : error instanceof Error ? error.message : 'Render failed'
        update(job.id, {status: cancelled ? 'cancelled' : 'failed', detail}, true)
      } finally {
        running = undefined
        void drain()
      }
    }

    return {
      ...restored,
      queue(plan, target) {
        const job: Job = {
          plan: snapshotProduction(plan), target, id: crypto.randomUUID(), order: ++order,
          status: 'queued', percent: 0, detail: 'Waiting',
        }
        persist(job)
        set(state => ({jobs: [...state.jobs, job]}))
        void drain()
      },
      play: playing => set({playing}),
      cancel(id) {
        const job = get().jobs.find(job => job.id === id)
        if (job?.status === 'rendering') {
          update(id, {detail: 'Cancelling…'})
          running?.abort()
        } else if (job?.status === 'queued') {
          retries.delete(id)
          update(id, {status: 'cancelled', detail: 'Cancelled'}, true)
        }
      },
      retry(id) {
        const job = get().jobs.find(job => job.id === id)
        if (!job || (job.status !== 'failed' && job.status !== 'cancelled' && job.status !== 'interrupted')) return
        retries.add(id)
        update(id, {status: 'queued', detail: 'Waiting', percent: 0}, true)
        void drain()
      },
      dismiss(id) {
        const job = get().jobs.find(job => job.id === id)
        if (!job || pending(job) || get().playing === id) return
        if (job.result?.previewId) void window.electronAPI.releaseProduction(job.result.previewId).catch(console.warn)
        persist({...job, status: 'cancelled'})
        set(state => ({jobs: state.jobs.filter(job => job.id !== id)}))
      },
    }
  })
}

export const useProductionStore = createProductionStore()
