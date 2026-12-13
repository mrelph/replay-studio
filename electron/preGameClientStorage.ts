import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { SafeStorage } from 'electron'
import { replaceFile } from './projectFiles'

export interface PreGameSession {
  userId: string
  accessToken: string
  refreshToken: string
  expiresAt: number
}

export interface PreGameCredentials {
  version: 1
  session: PreGameSession
  selectedTeamId: string | null
  keys: Record<string, string>
}

export type PreGameSafeStorage = Pick<SafeStorage, 'isEncryptionAvailable' | 'getSelectedStorageBackend' | 'encryptString' | 'decryptString'>

export function isId(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
}

export function isTeamKey(value: unknown): value is string {
  return typeof value === 'string' && /^rck_[a-zA-Z0-9_-]{1,124}$/.test(value)
}

export function isToken(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9_.-]{1,16384}$/.test(value)
}

export function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function decode(json: string): PreGameCredentials {
  const value = record(JSON.parse(json))
  const { userId, accessToken, refreshToken, expiresAt } = record(value.session)
  const { selectedTeamId } = value
  const keys = Object.entries(record(value.keys))
  if (value.version !== 1 || !isId(userId) || !isToken(accessToken) || !isToken(refreshToken) ||
      typeof expiresAt !== 'number' || !Number.isSafeInteger(expiresAt) || expiresAt <= 0 ||
      (selectedTeamId !== null && !isId(selectedTeamId)) ||
      !keys.every(([teamId, key]) => isId(teamId) && isTeamKey(key))) {
    throw new Error('Invalid PreGame credentials')
  }
  return {
    version: 1,
    session: { userId, accessToken, refreshToken, expiresAt },
    keys: Object.fromEntries(keys) as Record<string, string>,
    selectedTeamId,
  }
}

export function createPreGameClientStorage(userDataPath: string, safeStorage: PreGameSafeStorage, platform = process.platform) {
  const path = join(userDataPath, 'pre-game-session.enc')

  function requireEncryption() {
    // On Linux synchronous safeStorage exposes which backend encrypts the file.
    // Reject its hardcoded-password fallback, even when encryption is available.
    const available = safeStorage.isEncryptionAvailable()
    const backend = platform === 'linux' ? safeStorage.getSelectedStorageBackend() : undefined
    if (!available || backend === 'basic_text' || backend === 'unknown') {
      throw new Error('Unlock or enable your system credential store to sign in to PreGame.')
    }
  }

  return {
    requireEncryption,
    async read(): Promise<PreGameCredentials | null> {
      // Opening a game file needs no Keychain access on a signed-out Mac.
      let encrypted: string
      try {
        encrypted = await readFile(path, 'utf8')
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
        throw new Error('Could not read the saved PreGame sign-in.')
      }
      requireEncryption()
      try {
        return decode(safeStorage.decryptString(Buffer.from(encrypted, 'base64')))
      } catch {
        throw new Error('Could not unlock the saved PreGame sign-in. Unlock your credential store or reset the sign-in.')
      }
    },
    async write(credentials: PreGameCredentials) {
      requireEncryption()
      try {
        const encrypted = safeStorage.encryptString(JSON.stringify(credentials))
        await replaceFile(path, encrypted.toString('base64'))
      } catch {
        throw new Error('Could not save the PreGame sign-in in secure storage.')
      }
    },
    async clear() {
      try {
        await rm(path, { force: true })
      } catch {
        throw new Error('Could not remove the saved PreGame sign-in.')
      }
    },
  }
}
