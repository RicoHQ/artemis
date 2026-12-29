import { readFileSync } from 'node:fs'
import { PDFDocument } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { paperPdf, type PrintPaper } from '../src/lib/paperPdf'

const files = { regular: new Uint8Array(readFileSync('src/assets/paper-Regular.ttf')), bold: new Uint8Array(readFileSync('src/assets/paper-Bold.ttf')) }
const paper: PrintPaper = {
  title: 'Test Practice Paper', subtitle: 'IGCSE', duration_min: 20, total_marks: 6, instructions: 'Answer all questions.',
  items: [
    { type: 'mcq', marks: 1, stem: 'Which is a noble gas?', options: ['Oxygen', 'Argon', 'Nitrogen', 'Chlorine'], answer: { value: 'B' }, mark_scheme: [], steps: ['Noble gases are in Group VIII.'] },
    { type: 'numeric', marks: 2, stem: 'Solve $\\frac{x}{2} = 5$.', options: null, answer: { value: 10, tolerance: 0, show: '$x = 10$' }, mark_scheme: [{ text: 'Multiplies by 2', marks: 1 }, { text: '10', marks: 1 }], steps: ['$x = 2 \\times 5$'] },
    { type: 'written', marks: 3, stem: 'Explain why N₂ + 3H₂ ⇌ 2NH₃ is reversible.', options: null, answer: { model: 'Both reactions happen at once.' }, mark_scheme: [{ text: 'The products can react to form the reactants', marks: 3 }], steps: [] },
  ],
}
describe('PDF export', () => {
  it('makes a question paper and a mark scheme', async () => {
    for (const mode of ['paper', 'scheme'] as const) expect((await PDFDocument.load(await paperPdf(paper, mode, files))).getPageCount()).toBeGreaterThan(0)
  })
  it('adds pages for a long paper', async () => {
    const long = { ...paper, items: Array.from({ length: 12 }, () => paper.items[2]) }
    expect((await PDFDocument.load(await paperPdf(long, 'paper', files))).getPageCount()).toBeGreaterThan(2)
  })
  it('says which letters it cannot print instead of printing boxes', async () => {
    await expect(paperPdf({ ...paper, title: '数学' }, 'paper', files)).rejects.toThrow(/Print/)
  })
})
