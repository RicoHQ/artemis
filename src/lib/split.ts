import type { Region } from './types'

export interface Word { text: string; x: number; y: number }
export interface PageWords { width: number; height: number; words: Word[] }
export interface Found { number: number; regions: Region[] }

/**
 * Finds where each question starts. Question numbers sit in the left margin and
 * count up 1, 2, 3…, so the longest run of that kind wins; stray numbers on
 * covers, formula sheets and tables do not form such a run.
 * Positions are measured from the top of the page, as a share of its height.
 */
export function splitQuestions(pages: PageWords[]): Found[] {
  const starts: { n: number; page: number; y: number; x: number }[] = []
  pages.forEach((p, page) => {
    const rows = new Map<number, Word[]>()
    for (const w of p.words) {
      if (!w.text.trim()) continue
      const key = [...rows.keys()].find((k) => Math.abs(k - w.y) < 3) ?? w.y
      rows.set(key, [...(rows.get(key) ?? []), w])
    }
    for (const [y, row] of [...rows].sort((a, b) => a[0] - b[0])) {
      const line = [...row].sort((a, b) => a.x - b.x)
      const first = line[0]
      if (first.x > p.width * 0.2 || y > p.height * 0.955 || y < p.height * 0.025) continue
      const m = first.text.trim().match(/^(?:Question\s*)?(\d{1,2})(?=$|[\s.):]|\s*\()/i)
      if (!m) continue
      const n = Number(m[1])
      // A lone number with nothing beside it is a page number or a table cell, unless a part label follows.
      const alone = line.length === 1 && first.text.trim() === m[1]
      if (n >= 1 && n <= 60 && !(alone && y < p.height * 0.07)) starts.push({ n, page, y, x: first.x })
    }
  })
  let best: typeof starts = []
  starts.forEach((s, i) => {
    if (s.n !== 1) return
    const chain = [s]
    for (const next of starts.slice(i + 1)) {
      const last = chain[chain.length - 1]
      if (next.n === last.n + 1 && Math.abs(next.x - s.x) < 14) chain.push(next)
    }
    // On a tie the later run wins: "1 hour 15 minutes" on a cover can start one too.
    if (chain.length >= best.length) best = chain
  })
  return best.map((s, i) => {
    const end = best[i + 1]
    const lastPage = end ? end.page : pages.length - 1
    const regions: Region[] = []
    for (let page = s.page; page <= lastPage; page++) {
      const h = pages[page].height
      const top = page === s.page ? Math.max(0, (s.y - 12) / h) : 0.045
      const bottom = end && page === end.page ? Math.max(0, (end.y - 14) / h) : 0.955
      const hasText = pages[page].words.some((w) => w.text.trim() && w.y / h > top && w.y / h < bottom)
      if (bottom - top > 0.02 && hasText) regions.push({ page: page + 1, top, bottom })
    }
    return { number: s.n, regions }
  })
}
