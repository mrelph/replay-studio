import { MAX_TAG_LENGTH } from '@/utils/clipTags'

export interface RosterPlayer {
  number: string
  name: string
  tag: string
}

export function playerLabel(player: RosterPlayer) {
  return player.number ? `#${player.number} ${player.name}` : player.name
}

function playerTag(number: string, name: string) {
  const label = number ? `#${number} ${name}` : `Player ${name}`
  if (label.length <= MAX_TAG_LENGTH) return label
  let hash = 0
  for (const ch of label.toLowerCase()) hash = (Math.imul(hash, 31) + (ch.codePointAt(0) ?? 0)) >>> 0
  const suffix = `~${hash.toString(36).padStart(7, '0').slice(-5)}`
  return label.slice(0, MAX_TAG_LENGTH - suffix.length) + suffix
}

function parseCsv(text: string, separator: string) {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  let quoteClosed = false

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (ch === '"') {
      if (quoted && text[i + 1] === '"') {
        field += '"'
        i++
      } else if (quoted) {
        quoted = false
        quoteClosed = true
      } else if (!quoteClosed && !field.trim()) {
        quoted = true
      } else {
        throw new Error(`Unexpected quote in roster row ${rows.length + 1}.`)
      }
    } else if (!quoted && ch === separator) {
      row.push(field)
      field = ''
      quoteClosed = false
    } else if (!quoted && ch === '\n') {
      rows.push([...row, field])
      row = []
      field = ''
      quoteClosed = false
    } else if (quoteClosed && ch.trim()) {
      throw new Error(`Unexpected text after the closing quote in roster row ${rows.length + 1}.`)
    } else {
      field += ch
    }
  }
  if (quoted) throw new Error('A quoted roster field is missing its closing quote.')
  rows.push([...row, field])
  return rows
}

const NUMBER_HEADER = /^(#|no\.?|number|jersey(?: ?number| ?no\.?)?)$/i
const NAME_HEADER = /^(player(?: ?name)?|name|full ?name)$/i
const FIRST_NAME_HEADER = /^(first(?: ?name)?|given ?name)$/i
const LAST_NAME_HEADER = /^(last(?: ?name)?|surname|family ?name)$/i
export const MAX_ROSTER_PLAYERS = 250
export const MAX_ROSTER_BYTES = 256 * 1024

/** Accepts a roster table or one jersey/name entry per line. Validates the entire import before saving. */
export function parseRoster(raw: string): RosterPlayer[] {
  if (raw.length > MAX_ROSTER_BYTES) throw new Error('Roster text is too large.')
  const input = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim()
  if (!input) throw new Error('Enter or choose a roster first.')

  const firstLine = input.split('\n', 1)[0]
  const separator = firstLine.includes('\t') ? '\t' : ','
  const table = firstLine.includes(separator)
  const rows = table ? parseCsv(input, separator) : input.split('\n').map((line) => [line])
  const headers = rows[0].map((value) => value.trim())
  const numberColumn = headers.findIndex((value) => NUMBER_HEADER.test(value))
  const nameColumn = headers.findIndex((value) => NAME_HEADER.test(value))
  const firstNameColumn = headers.findIndex((value) => FIRST_NAME_HEADER.test(value))
  const lastNameColumn = headers.findIndex((value) => LAST_NAME_HEADER.test(value))
  const hasHeader = nameColumn >= 0 || firstNameColumn >= 0 || lastNameColumn >= 0 || numberColumn >= 0
  const players = new Map<string, RosterPlayer>()

  for (const [index, row] of rows.entries()) {
    if ((index === 0 && hasHeader) || row.every((value) => !value.trim())) continue
    let number = hasHeader ? row[numberColumn] ?? '' : table ? row[0] : ''
    let name = hasHeader
      ? row[nameColumn] ?? [row[firstNameColumn], row[lastNameColumn]].filter(Boolean).join(' ')
      : table ? row[1] ?? '' : row[0]
    if (!hasHeader && !table) {
      const jersey = /^#?(\d{1,3})\s+(.+)$/.exec(name.trim())
      if (jersey) [, number, name] = jersey
    }
    number = number.trim().replace(/^#/, '')
    name = name.trim().replace(/\s+/g, ' ')
    if ((number && !/^\d{1,3}$/.test(number)) || !name || name.length > 120) {
      throw new Error(`Roster row ${index + 1} needs a player name and an optional jersey number from 0 to 999.`)
    }
    const tag = playerTag(number, name)
    const existing = players.get(tag.toLowerCase())
    if (existing && (existing.number !== number || existing.name.toLowerCase() !== name.toLowerCase())) {
      throw new Error(`Roster row ${index + 1} matches the tag for another player. Add a distinct jersey number.`)
    }
    if (!existing) players.set(tag.toLowerCase(), { number, name, tag })
  }

  if (players.size === 0) throw new Error('The roster has no players.')
  if (players.size > MAX_ROSTER_PLAYERS) throw new Error(`A roster can have up to ${MAX_ROSTER_PLAYERS} players.`)
  return Array.from(players.values())
}
