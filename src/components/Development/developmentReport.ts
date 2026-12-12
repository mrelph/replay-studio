import { sanitizeFilenameComponent } from '@/export/clipFilename'
import { formatTimelineTime } from '@/utils/timelineViewport'
import { gameLabel, skillBreakdown, type CoachingEntry, type DevelopmentClip } from './developmentModel'
import type { DevelopmentJournal } from './developmentStore'

function escape(value: string) {
  return value.replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!)
}

export function developmentReport(player: string, teamSeason: string, clips: DevelopmentClip[], journal: DevelopmentJournal, history: CoachingEntry[]) {
  const gameClips = new Map<DevelopmentClip['game'], DevelopmentClip[]>()
  for (const pick of clips) {
    const entries = gameClips.get(pick.game) ?? []
    entries.push(pick)
    gameClips.set(pick.game, entries)
  }
  const skills = skillBreakdown(clips).map((skill) => (
    `<tr><th scope="row">${escape(skill.label)}</th><td>${skill.positive}</td><td>${skill.improvement}</td><td>${skill.total}</td></tr>`
  )).join('')
  const evidence = [...gameClips].map(([game, entries]) => `
    <h3>${escape([game.date, gameLabel(game), game.score].filter(Boolean).join(' · '))}</h3>
    <ul>${entries.map(({ clip, skills, classification }) => `<li><strong>${escape(clip.name)}</strong>
      <small>${escape([`${formatTimelineTime(clip.start, 1)} – ${formatTimelineTime(clip.end, 1)}`, classification, ...skills].filter(Boolean).join(' · '))}</small>
      ${clip.notes ? `<p>${escape(clip.notes)}</p>` : ''}</li>`).join('')}</ul>
  `).join('')
  const objectives = journal.objectives.map(({ title, updates }) => `<li><strong>${escape(title)}</strong>
    <ul>${updates.map(({ date, status, note }) => `<li>${escape(date.slice(0, 10))} · ${escape(status)}${note ? `<p>${escape(note)}</p>` : ''}</li>`).join('')}</ul></li>`).join('')
  const coaching = [...history, ...journal.notes.map((note) => ({ ...note, objectives: '' }))].sort((a, b) => b.date.localeCompare(a.date)).map(({ date, game, comments, objectives }) => (
    `<li><strong>${escape([date.slice(0, 10), game].filter(Boolean).join(' · ') || 'Undated game')}</strong>
      ${comments ? `<p>${escape(comments)}</p>` : ''}${objectives ? `<p><strong>Game objectives</strong> ${escape(objectives)}</p>` : ''}</li>`
  )).join('')
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(player)} · Player development report</title>
<style>
  body{max-width:52rem;margin:3rem auto;padding:0 1.5rem;font:15px/1.55 system-ui,sans-serif;color:#182237}
  h1,h2,h3{line-height:1.2;margin-bottom:.6rem} h1{font-size:2.5rem} h2{margin-top:2rem;border-bottom:1px solid #adb9ca;padding-bottom:.4rem}
  h3,li{break-inside:avoid} h2,h3{break-after:avoid} p{white-space:pre-wrap;overflow-wrap:anywhere;margin:.3rem 0}
  small{display:block;color:#3e4f67} table{width:100%;border-collapse:collapse} th,td{text-align:left;border-bottom:1px solid #d8e0ea;padding:.4rem}
  li{margin:.5rem 0} @media print{body{margin:0;padding:0}thead{display:table-header-group}}
</style></head><body><header><p>Player development report</p><h1>${escape(player)}</h1><p>${escape(teamSeason)}</p></header>
<section><h2>Skill breakdown</h2>${skills ? `<table><thead><tr><th>Skill</th><th>Positive</th><th>Improvement</th><th>Total</th></tr></thead><tbody>${skills}</tbody></table>` : '<p>No tagged clips.</p>'}</section>
<section><h2>Objectives and progress</h2>${objectives ? `<ul>${objectives}</ul>` : '<p>No season objectives recorded.</p>'}</section>
<section><h2>Coaching history</h2>${coaching ? `<ul>${coaching}</ul>` : '<p>No coaching notes recorded.</p>'}</section>
<section><h2>Clips by game</h2>${evidence || '<p>No clips recorded.</p>'}</section></body></html>`
}

export function downloadDevelopmentReport(player: string, html: string) {
  const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = `${sanitizeFilenameComponent(player).slice(0, 80) || 'Player'} - Development report.html`
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}
