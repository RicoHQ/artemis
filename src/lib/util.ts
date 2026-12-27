import type { Boundary, Subject } from './types'

/** Reads the number in a typed answer. Mirrors parse_number in the database. */
export function parseNumber(text: string): number | null {
  const v = text.toLowerCase().replace(/[\s,]/g, '').replace(/−/g, '-').replace(/×/g, 'x').replace(/x10\^?\(?([-+]?\d+)\)?/, 'e$1')
  const m = v.match(/^[^\d.+-]*([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d{1,3})?)(?:\/(\d+\.?\d*))?/)
  if (!m) return null
  const n = m[2] ? Number(m[1]) / Number(m[2]) : Number(m[1])
  return Number.isFinite(n) ? n : null
}
export function isRight(type: string, key: { value?: string | number; tolerance?: number }, given: string): boolean {
  if (type === 'mcq') return given.trim().toUpperCase() === String(key.value).toUpperCase() && given !== ''
  const n = parseNumber(given)
  if (type !== 'numeric' || n === null) return false
  const t = Number(key.value)
  return Math.abs(n - t) <= (key.tolerance ?? 0) + 1e-9 * Math.max(Math.abs(t), 1e-30)
}
export const gradeFor = (percent: number, boundaries: Boundary[]) =>
  [...boundaries].sort((a, b) => b.min - a.min).find((b) => percent >= b.min)?.grade ?? (boundaries.length ? 'U' : '')
export const presets: Record<string, Boundary[]> = {
  'A* to G': [['A*', 90], ['A', 80], ['B', 70], ['C', 60], ['D', 50], ['E', 40], ['F', 30], ['G', 20]].map(([g, m]) => ({ grade: g as string, min: m as number })),
  '9 to 1': [90, 80, 70, 60, 50, 40, 30, 20, 10].map((min, i) => ({ grade: String(9 - i), min })),
  'A* to E': [['A*', 90], ['A', 80], ['B', 70], ['C', 60], ['D', 50], ['E', 40]].map(([g, m]) => ({ grade: g as string, min: m as number })),
}
export const when = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : ''
export const size = (b: number) => (b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`)
export const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`
export const boardName = { cambridge: 'Cambridge', edexcel: 'Edexcel' } as const
export const levelName = (s: Pick<Subject, 'board' | 'level'>) => (s.level === 'as-a' ? 'AS and A Level' : s.board === 'edexcel' ? 'International GCSE' : 'IGCSE')
export const safeName = (s: string) => s.replace(/[^\p{L}\p{N} ._-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'file'
export function shuffle<T>(list: readonly T[]): T[] {
  const a = [...list]
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]] }
  return a
}
export function saveBlob(blob: Blob, name: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  document.body.append(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000)
}
export const csv = (rows: (string | number | null)[][]) =>
  '\uFEFF' + rows.map((r) => r.map((c) => {
    let s = String(c ?? '')
    if (/^[=+\-@\t\r]/.test(s) && Number.isNaN(Number(s))) s = `'${s}`
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }).join(',')).join('\r\n')

/** Works out what a paper is from the names exam boards give their files. */
export function readFilename(name: string): { kind: 'qp' | 'ms' | 'insert' | 'other'; code?: string; year?: number; series?: string; paper?: string } {
  const n = name.replace(/\.pdf$/i, '')
  const cie = n.match(/\b(\d{4})[_-]([msw])(\d{2})[_-](qp|ms|in|ir|er|gt|ci|sf|pm)(?:[_-]?(\d{1,2}))?/i)
  if (cie) {
    const kind = ({ qp: 'qp', ms: 'ms', in: 'insert', sf: 'insert', pm: 'insert' } as const)[cie[4].toLowerCase() as 'qp'] ?? 'other'
    return { kind, code: cie[1], year: 2000 + Number(cie[3]), series: { m: 'Feb/March', s: 'May/June', w: 'Oct/Nov' }[cie[2].toLowerCase()], paper: cie[5] }
  }
  const ed = n.match(/\b([4-9XWY][A-Z]{2}\d{1,2})(?:[-_/ ]?(\d{1,2}[A-Z]{0,2}))?/i)
  const date = n.match(/(20\d{2})(\d{2})(\d{2})/) ?? n.match(/(?:^|\D)(20\d{2})(?!\d)/)
  const month = date?.[2] ? Number(date[2]) : /jan/i.test(n) ? 1 : /jun|may/i.test(n) ? 6 : /oct|nov/i.test(n) ? 11 : 0
  return {
    kind: /mark.?scheme|\bms\b|_ms|rms|msc/i.test(n) ? 'ms' : /insert|source|resource/i.test(n) ? 'insert' : /que|question|\bqp\b|_qp/i.test(n) ? 'qp' : 'other',
    code: ed?.[1].toUpperCase(), paper: ed?.[2]?.toUpperCase(), year: date ? Number(date[1]) : undefined,
    series: month ? (month <= 3 ? 'January' : month <= 8 ? 'May/June' : 'Oct/Nov') : undefined,
  }
}

/** Lit share of the real moon tonight, from 0 to 1, and whether it is growing. */
export function moonTonight(now = Date.now()) {
  const age = (((now - Date.UTC(2000, 0, 6, 18, 14)) / 86_400_000) % 29.530588853 + 29.530588853) % 29.530588853
  return { lit: (1 - Math.cos((age / 29.530588853) * 2 * Math.PI)) / 2, waxing: age < 14.77 }
}
