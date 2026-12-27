import { PDFDocument, StandardFonts } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { splitQuestions, type PageWords } from '../src/lib/split'
import { csv, gradeFor, isRight, moonTonight, parseNumber, presets, readFilename } from '../src/lib/util'

const page = (...words: [string, number, number][]): PageWords => ({ width: 595, height: 842, words: words.map(([text, x, y]) => ({ text, x, y })) })

describe('splitting papers into questions', () => {
  it('skips the cover, page numbers and numbers inside questions', () => {
    const found = splitQuestions([
      page(['1 hour 15 minutes', 50, 300], ['INSTRUCTIONS', 50, 340], ['2', 297, 820]),
      page(['2', 297, 40], ['1', 50, 80], ['A ball is dropped.', 70, 80], ['(a)', 70, 120], ['Find its speed.', 90, 120], ['3', 200, 300], ['2', 50, 500], ['State two forces.', 70, 500]),
      page(['continued work', 70, 100], ['3', 50, 400], ['Define mass.', 70, 400]),
    ])
    expect(found.map((f) => f.number)).toEqual([1, 2, 3])
    expect(found[1].regions.map((r) => r.page)).toEqual([2, 3])
    expect(found[0].regions[0].bottom).toBeLessThan(500 / 842)
  })
  it('reads mark scheme rows such as 1(a)', () => {
    const found = splitQuestions([page(['Question', 50, 60], ['Answer', 150, 60], ['1(a)', 50, 100], ['4.5 N', 150, 100], ['1(b)', 50, 150], ['upwards', 150, 150], ['2(a)', 50, 300], ['mass', 150, 300])])
    expect(found.map((f) => f.number)).toEqual([1, 2])
  })
  it('returns nothing for a scan with no text', () => expect(splitQuestions([page()])).toEqual([]))
})

describe('file names', () => {
  it.each([
    ['0625_s23_qp_42.pdf', { kind: 'qp', code: '0625', year: 2023, series: 'May/June', paper: '42' }],
    ['9702_w19_ms_11.pdf', { kind: 'ms', code: '9702', year: 2019, series: 'Oct/Nov', paper: '11' }],
    ['4ma1-1h-que-20230520.pdf', { kind: 'qp', code: '4MA1', year: 2023, series: 'May/June', paper: '1H' }],
    ['WMA11_01_rms_20220303.pdf', { kind: 'ms', code: 'WMA11', year: 2022, series: 'January', paper: '01' }],
  ])('%s', (name, want) => expect(readFilename(name)).toEqual(want))
})

describe('marking', () => {
  it('matches the database rules', () => {
    expect(parseNumber('3 × 10^8 m/s')).toBe(3e8)
    expect(parseNumber('−2.5')).toBe(-2.5)
    expect(parseNumber('3/4')).toBe(0.75)
    expect(parseNumber('abc')).toBeNull()
    expect(isRight('numeric', { value: 9.81, tolerance: 0.05 }, '9.8 m/s²')).toBe(true)
    expect(isRight('mcq', { value: 'B' }, 'b')).toBe(true)
    expect(isRight('mcq', { value: 'B' }, '')).toBe(false)
  })
  it('finds grades', () => {
    expect(gradeFor(91, presets['A* to G'])).toBe('A*')
    expect(gradeFor(79.9, presets['A* to G'])).toBe('B')
    expect(gradeFor(5, presets['9 to 1'])).toBe('U')
  })
  it('protects spreadsheets from formulas in names', () => expect(csv([['=cmd()', -3, 'a,b']])).toContain(`'=cmd(),-3,"a,b"`))
  it('knows the moon', () => {
    expect(moonTonight(Date.UTC(2024, 0, 25, 17, 54)).lit).toBeGreaterThan(0.98)
    expect(moonTonight(Date.UTC(2024, 3, 8, 18, 21)).lit).toBeLessThan(0.02)
  })
})

describe('pdf library', () => {
  it('keeps the page order it is given', async () => {
    const doc = await PDFDocument.create(); const font = await doc.embedFont(StandardFonts.Helvetica)
    for (let i = 0; i < 3; i++) doc.addPage([100 + i, 200]).drawText(String(i), { font })
    const out = await PDFDocument.create()
    for (const p of await out.copyPages(await PDFDocument.load(await doc.save()), [2, 0])) out.addPage(p)
    expect((await PDFDocument.load(await out.save())).getPages().map((p) => p.getWidth())).toEqual([102, 100])
  })
})
