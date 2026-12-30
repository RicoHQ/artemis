import fontkit from '@pdf-lib/fontkit'
import { liteAdaptor } from 'mathjax-full/js/adaptors/liteAdaptor.js'
import { RegisterHTMLHandler } from 'mathjax-full/js/handlers/html.js'
import { TeX } from 'mathjax-full/js/input/tex.js'
import 'mathjax-full/js/input/tex/ams/AmsConfiguration.js'
import 'mathjax-full/js/input/tex/base/BaseConfiguration.js'
import { mathjax } from 'mathjax-full/js/mathjax.js'
import { SVG } from 'mathjax-full/js/output/svg.js'
import {
  appendBezierCurve, closePath, concatTransformationMatrix, fill, lineTo, moveTo, PDFDocument, popGraphicsState, pushGraphicsState,
  rgb, setFillingRgbColor, StandardFonts, type PDFFont, type PDFImage, type PDFOperator, type PDFPage,
} from 'pdf-lib'
import type { Answer, Point, QType } from './types'

export interface PrintItem { type: QType; marks: number; stem: string; options: string[] | null; answer: Answer; mark_scheme: Point[]; steps: string[] }
export interface PrintPaper { title: string; subtitle: string; duration_min: number; total_marks: number; instructions: string; items: PrintItem[] }
export type PrintMode = 'paper' | 'scheme'

// Maths ---------------------------------------------------------------------
const adaptor = liteAdaptor()
RegisterHTMLHandler(adaptor)
const doc = mathjax.document('', { InputJax: new TeX({ packages: ['base', 'ams'] }), OutputJax: new SVG({ fontCache: 'none' }) })
type M = [number, number, number, number, number, number]
const times = (m: M, n: M): M => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]]
interface Shape { d: string; m: M }
interface MathBox { width: number; up: number; down: number; shapes: Shape[] }
const cache = new Map<string, MathBox>()

function transform(text: string | null): M {
  let m: M = [1, 0, 0, 1, 0, 0]
  for (const [, kind, args] of (text ?? '').matchAll(/(translate|scale)\(([^)]*)\)/g)) {
    const [a, b] = args.split(/[\s,]+/).map(Number)
    m = times(m, kind === 'translate' ? [1, 0, 0, 1, a, b || 0] : [a, 0, 0, Number.isFinite(b) ? b : a, 0, 0])
  }
  return m
}
/** Turns TeX into plain outlines, measured in thousandths of the text size. */
export function mathBox(tex: string, display = false): MathBox {
  const key = `${display}${tex}`
  const hit = cache.get(key)
  if (hit) return hit
  const svg = adaptor.firstChild(doc.convert(tex, { display })) as never
  const [, y, width, height] = adaptor.getAttribute(svg, 'viewBox').split(' ').map(Number)
  const shapes: Shape[] = []
  const walk = (node: never, m: M) => {
    const kind = adaptor.kind(node)
    if (kind === '#text' || kind === '#comment') return
    const get = (n: string) => adaptor.getAttribute(node, n) as string | null
    let here = times(m, transform(get('transform')))
    if (kind === 'text' || kind === 'merror') throw new Error(`Maths that cannot be drawn: ${tex}`)
    if (kind === 'path') shapes.push({ d: get('d') ?? '', m: here })
    if (kind === 'rect') { const [x, ry, w, h] = ['x', 'y', 'width', 'height'].map((n) => Number(get(n) ?? 0)); if (w && h) shapes.push({ d: `M${x} ${ry}H${x + w}V${ry + h}H${x}Z`, m: here }) }
    if (kind === 'svg' && node !== svg) {
      const [vx, vy, vw, vh] = (get('viewBox') ?? '0 0 1 1').split(' ').map(Number)
      here = times(here, [1, 0, 0, 1, Number(get('x') ?? 0), Number(get('y') ?? 0)])
      here = times(here, times([Number(get('width') ?? vw) / vw, 0, 0, Number(get('height') ?? vh) / vh, 0, 0], [1, 0, 0, 1, -vx, -vy]))
    }
    for (const child of adaptor.childNodes(node) as never[]) walk(child, here)
  }
  walk(svg, [1, 0, 0, 1, 0, 0])
  // The drawing is y-down; the page is y-up.
  const box = { width, up: -y, down: height + y, shapes: shapes.map((s) => ({ d: s.d, m: times([1, 0, 0, -1, 0, 0], s.m) })) }
  cache.set(key, box)
  return box
}
function outline(d: string): PDFOperator[] {
  const out: PDFOperator[] = []
  let x = 0, y = 0, qx = 0, qy = 0, sx = 0, sy = 0, last = ''
  const curve = (cx: number, cy: number, nx: number, ny: number) => {
    out.push(appendBezierCurve(x + (2 / 3) * (cx - x), y + (2 / 3) * (cy - y), nx + (2 / 3) * (cx - nx), ny + (2 / 3) * (cy - ny), nx, ny))
    qx = cx; qy = cy; x = nx; y = ny
  }
  for (const [, c, raw] of d.matchAll(/([MLHVQTZ])([^MLHVQTZ]*)/g)) {
    const n = (raw.match(/-?(?:\d+\.?\d*|\.\d+)/g) ?? []).map(Number)
    if (c === 'M') { x = sx = n[0]; y = sy = n[1]; out.push(moveTo(x, y)); for (let i = 2; i < n.length; i += 2) { x = n[i]; y = n[i + 1]; out.push(lineTo(x, y)) } }
    if (c === 'L') for (let i = 0; i < n.length; i += 2) { x = n[i]; y = n[i + 1]; out.push(lineTo(x, y)) }
    if (c === 'H') for (const v of n) { x = v; out.push(lineTo(x, y)) }
    if (c === 'V') for (const v of n) { y = v; out.push(lineTo(x, y)) }
    if (c === 'Q') for (let i = 0; i < n.length; i += 4) curve(n[i], n[i + 1], n[i + 2], n[i + 3])
    if (c === 'T') for (let i = 0; i < n.length; i += 2) { const smooth = i > 0 || last === 'Q' || last === 'T'; curve(smooth ? 2 * x - qx : x, smooth ? 2 * y - qy : y, n[i], n[i + 1]) }
    if (c === 'Z') { out.push(closePath()); x = sx; y = sy }
    last = c
  }
  return out
}

// Text ----------------------------------------------------------------------
interface Fonts { regular: PDFFont; bold: PDFFont; code: PDFFont; has: Set<number>; image: (png: string) => { it?: PDFImage } }
type Piece = { text: string; font: PDFFont } | { math: MathBox }
interface Row { height: number; draw: (page: PDFPage, x: number, y: number) => void }
const SYMBOLS: Record<string, string> = { '→': '\\rightarrow', '←': '\\leftarrow', '≡': '\\equiv', 'ₙ': '{}_n', '⇌': '\\rightleftharpoons', '≥': '\\ge', '≤': '\\le', '√': '\\surd', '✓': '\\checkmark', '≈': '\\approx', '≠': '\\ne', '∞': '\\infty', '∴': '\\therefore' }
const INK = rgb(0, 0, 0)
const GREY = rgb(0.6, 0.6, 0.6)
const MATH = 1.05

function pieces(text: string, font: PDFFont, fonts: Fonts): Piece[] {
  const out: Piece[] = []
  let run = ''
  const flush = () => { if (run) out.push({ text: run, font }); run = '' }
  for (const ch of text) {
    if (SYMBOLS[ch]) { flush(); out.push({ math: mathBox(SYMBOLS[ch]) }) }
    else if (fonts.has.has(ch.codePointAt(0)!)) run += ch
    else throw new Error('This paper uses letters that the PDF export cannot show. Use Print instead, then choose "Save as PDF".')
  }
  flush()
  return out
}
const pieceWidth = (p: Piece, size: number) => ('math' in p ? (p.math.width / 1000) * size * MATH : p.font.widthOfTextAtSize(p.text, size))

// Other writing systems --------------------------------------------------------
// Arabic, Hindi, Chinese, Thai and others need fonts and shaping that a PDF library does not have.
// The browser can draw them, so those lines are drawn by the browser and placed as sharp pictures.
const RTL = /^[^\p{L}]*[\p{Script=Arabic}\p{Script=Hebrew}]/u
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u
const drawable = (text: string, fonts: Fonts) => [...text].every((c) => SYMBOLS[c] || /\s/.test(c) || fonts.has.has(c.codePointAt(0)!))
function tokens(text: string): string[] {
  if (!UNSPACED.test(text)) return text.split(/(?<=\s)/)
  const out: string[] = []
  // Punctuation stays with the word before it, so no line starts with a full stop.
  for (const { segment } of new Intl.Segmenter(undefined, { granularity: 'word' }).segment(text)) { if (out.length && /^[\p{P}\s\p{M}]+$/u.test(segment) && !/^[(（「『“]/.test(segment)) out[out.length - 1] += segment; else out.push(segment) }
  return out
}
function pictureRows(text: string, width: number, size: number, bold: boolean, fonts: Fonts): Row[] {
  if (typeof document === 'undefined') throw new Error('This paper uses letters that the PDF export cannot show. Use Print instead, then choose "Save as PDF".')
  const S = 4, rtl = RTL.test(text), high = size * 1.75, face = `${bold ? 'bold ' : ''}${size * S}px 'STIX Two Text', 'Noto Serif', serif`
  const measure = document.createElement('canvas').getContext('2d')!; measure.font = face
  const lines: string[] = []; let now = ''
  for (const t of tokens(text)) { if (now && measure.measureText((now + t).trimEnd()).width > width * S) { lines.push(now); now = t } else now += t }
  if (now) lines.push(now)
  return lines.map((l) => {
    const words = l.trim(), wide = Math.min(width, measure.measureText(words).width / S + 4)
    const canvas = document.createElement('canvas'); canvas.width = Math.ceil(wide * S); canvas.height = Math.ceil(high * S)
    const c = canvas.getContext('2d')!; c.font = face; c.direction = rtl ? 'rtl' : 'ltr'; c.textAlign = 'left'; c.textBaseline = 'alphabetic'; c.fillText(words, S, high * 0.68 * S, (wide - 2) * S)
    const slot = fonts.image(canvas.toDataURL('image/png'))
    // Long right-to-left lines start at the right-hand side. Short ones stay beside their label.
    const shift = rtl && (lines.length > 1 || wide > width * 0.55) ? width - wide : 0
    return { height: high, draw: (page, x, y) => { if (slot.it) page.drawImage(slot.it, { x: x + shift - 1, y: y - high + size * 0.1, width: wide, height: high }) } }
  })
}

/** Breaks text with maths into lines that fit the width. */
function textRows(source: string, width: number, size: number, fonts: Fonts, font = fonts.regular): Row[] {
  const rows: Row[] = []
  const HIDE = '\uE000'
  const real = (s: string, tex = false) => s.replaceAll(HIDE, tex ? '\\$' : '$')
  const line = (atoms: Piece[][], gap: number): Row => {
    const maths = atoms.flat().filter((p): p is { math: MathBox } => 'math' in p).map((p) => p.math)
    const up = Math.max(size * 0.95, ...maths.map((m) => (m.up / 1000) * size * MATH + 1.5))
    const down = Math.max(size * 0.42, ...maths.map((m) => (m.down / 1000) * size * MATH + 1.5))
    return { height: up + down, draw: (page, x, y) => {
      let at = x
      for (const atom of atoms) {
        for (const p of atom) {
          if ('math' in p) drawMath(page, p.math, at, y - up, size * MATH)
          else page.drawText(p.text, { x: at, y: y - up, size, font: p.font, color: INK })
          at += pieceWidth(p, size)
        }
        at += gap
      }
    } }
  }
  const parts = source.replaceAll('\\$', HIDE).split(/(```[\s\S]*?```|\$\$[\s\S]+?\$\$)/g)
  for (const part of parts) {
    if (part.startsWith('```')) {
      for (const l of real(part.slice(3, -3)).replace(/^\n|\n$/g, '').split('\n')) rows.push({ height: size * 1.3, draw: (page, x, y) => {
        let at = x + 8
        for (const bit of l.split(/([^\x20-\x7E])/g)) {
          if (!bit) continue
          if (/^[\x20-\x7E]/.test(bit)) { page.drawText(bit, { x: at, y: y - size, size: size * 0.88, font: fonts.code, color: INK }); at += fonts.code.widthOfTextAtSize(bit, size * 0.88) }
          else for (const p of pieces(bit, font, fonts)) { if ('math' in p) drawMath(page, p.math, at, y - size, size * MATH); else page.drawText(p.text, { x: at, y: y - size, size, font: p.font, color: INK }); at += pieceWidth(p, size) }
        }
      } })
      rows.push({ height: 4, draw: () => {} })
      continue
    }
    if (part.startsWith('$$')) {
      const m = mathBox(real(part.slice(2, -2), true), true)
      const s = Math.min(size * MATH, (width / m.width) * 1000)
      rows.push({ height: ((m.up + m.down) / 1000) * s + 8, draw: (page, x, y) => drawMath(page, m, x + (width - (m.width / 1000) * s) / 2, y - 4 - (m.up / 1000) * s, s) })
      continue
    }
    const paragraphs = part.split(/\n{2,}/).filter((p) => p.trim())
    paragraphs.forEach((para, i) => {
      if (i || rows.length) rows.push({ height: 5, draw: () => {} })
      for (const hard of para.trim().split('\n')) {
        if (!/\$[^$]+\$/.test(hard) && !drawable(real(hard), fonts)) { rows.push(...pictureRows(real(hard), width, size, font === fonts.bold, fonts)); continue }
        // An atom is a run with no spaces in it, so "$x$," never breaks before the comma.
        const atoms: Piece[][] = [[]]
        for (const bit of hard.split(/(\$[^$]+\$)/g)) {
          if (bit.length > 2 && bit.startsWith('$')) { atoms[atoms.length - 1].push({ math: mathBox(real(bit.slice(1, -1), true)) }); continue }
          real(bit).split(/(\s+)/).forEach((w) => { if (!w) return; if (/^\s+$/.test(w)) atoms.push([]); else atoms[atoms.length - 1].push(...pieces(w, font, fonts)) })
        }
        const gap = font.widthOfTextAtSize(' ', size)
        let now: Piece[][] = []; let used = 0
        for (const atom of atoms.filter((a) => a.length)) {
          const w = atom.reduce((n, p) => n + pieceWidth(p, size), 0)
          if (now.length && used + gap + w > width) { rows.push(line(now, gap)); now = []; used = 0 }
          used += (now.length ? gap : 0) + w; now.push(atom)
        }
        if (now.length) rows.push(line(now, gap))
      }
    })
  }
  return rows
}
function drawMath(page: PDFPage, box: MathBox, x: number, y: number, size: number) {
  const s = size / 1000
  for (const { d, m } of box.shapes) page.pushOperators(pushGraphicsState(), concatTransformationMatrix(...times([s, 0, 0, s, x, y], m)), setFillingRgbColor(0, 0, 0), ...outline(d), fill(), popGraphicsState())
}

// Page layout -----------------------------------------------------------------
const W = 595.28, H = 841.89, LEFT = 54, RIGHT = 54, TOP = 62, BOTTOM = 56, NUMBER = 26, MARKS = 40, SIZE = 11.5
const space = (height: number): Row => ({ height, draw: () => {} })
const indent = (rows: Row[], by: number, label?: (page: PDFPage, x: number, y: number) => void): Row[] =>
  rows.map((r, i) => ({ height: r.height, draw: (page, x, y) => { if (!i) label?.(page, x, y); r.draw(page, x + by, y) } }))

export async function paperPdf(paper: PrintPaper, mode: PrintMode, files: { regular: Uint8Array; bold: Uint8Array }): Promise<Uint8Array> {
  const pdf = await PDFDocument.create()
  pdf.registerFontkit(fontkit)
  const [regular, bold, code] = await Promise.all([pdf.embedFont(files.regular, { subset: true }), pdf.embedFont(files.bold, { subset: true }), pdf.embedFont(StandardFonts.Courier)])
  const jobs: Promise<unknown>[] = []
  const image = (png: string) => { const slot: { it?: PDFImage } = {}; jobs.push(pdf.embedPng(png).then((it) => { slot.it = it })); return slot }
  const fonts: Fonts = { regular, bold, code, has: new Set(regular.getCharacterSet()), image }
  const heading = mode === 'scheme' ? `${paper.title}: mark scheme` : paper.title
  pdf.setTitle(heading); pdf.setAuthor('Artemis'); pdf.setCreator('Artemis')
  const text = (s: string, width: number, size = SIZE, font = regular) => textRows(s, width, size, fonts, font)
  const inner = W - LEFT - RIGHT - NUMBER - MARKS - 12
  let page = pdf.addPage([W, H]); let y = H - TOP
  const newPage = () => { page = pdf.addPage([W, H]); y = H - TOP }
  const put = (rows: Row[], x: number) => { for (const r of rows) { if (y - r.height < BOTTOM) newPage(); r.draw(page, x, y); y -= r.height } }

  const title = text(heading, W - LEFT - RIGHT, 20, bold)
  await Promise.all(jobs)
  put(title, LEFT); y -= 4
  put(text(`${paper.subtitle}. ${paper.total_marks} marks. ${paper.duration_min} minutes.`, W - LEFT - RIGHT), LEFT); y -= 12
  if (mode === 'paper') {
    let x = LEFT
    for (const [label, width] of [['Name', 250], ['Class', 90], ['Date', 90]] as const) {
      page.drawText(label, { x, y: y - 11, size: SIZE, font: regular })
      const from = x + regular.widthOfTextAtSize(label, SIZE) + 6
      page.drawLine({ start: { x: from, y: y - 13 }, end: { x: x + width - 12, y: y - 13 }, thickness: 0.6, color: GREY }); x += width + 14
    }
    y -= 32
    if (paper.instructions) { put(text(paper.instructions, W - LEFT - RIGHT), LEFT); y -= 6 }
  }
  page.drawLine({ start: { x: LEFT, y }, end: { x: W - RIGHT, y }, thickness: 1.2, color: INK }); y -= 14

  for (const [index, item] of paper.items.entries()) {
    const rows: Row[] = []
    if (mode === 'paper') {
      rows.push(...text(item.stem, inner))
      if (item.type === 'mcq') (item.options ?? []).forEach((o, i) => rows.push(space(7), ...indent(text(o, inner - 24), 24, (p, x, top) => p.drawText('ABCDEFGH'[i], { x, y: top - SIZE * 0.95, size: SIZE, font: bold }))))
      else {
        const lines = item.type === 'numeric' ? Math.min(6, item.marks + 2) : Math.min(24, item.marks * 2)
        rows.push(space(6), ...Array.from({ length: lines }, (): Row => ({ height: 23, draw: (p, x, top) => p.drawLine({ start: { x, y: top - 22 }, end: { x: x + inner, y: top - 22 }, thickness: 0.5, color: GREY }) })))
      }
    } else {
      const a = item.answer
      const shown = item.type === 'mcq' ? String(a.value ?? '') : item.type === 'numeric' ? (a.show ?? `${a.value ?? ''}${a.unit ? ` ${a.unit}` : ''}`) : ''
      if (shown) rows.push(...text(shown, inner, SIZE, bold), space(4))
      for (const p of item.mark_scheme) rows.push(...indent(text(p.text, inner - 34), 0, (pg, x, top) => pg.drawText(`[${p.marks}]`, { x: x + inner - 22, y: top - SIZE * 0.95, size: SIZE, font: regular })), space(3))
      if (item.type === 'written' && a.model) rows.push(space(3), ...text('Model answer', inner, SIZE, bold), ...text(a.model, inner), space(3))
      if (item.steps.length) { rows.push(space(3), ...text('Steps', inner, SIZE, bold)); item.steps.forEach((s, i) => rows.push(...indent(text(s, inner - 18), 18, (p, x, top) => p.drawText(`${i + 1}`, { x, y: top - SIZE * 0.95, size: SIZE, font: regular })), space(2))) }
    }
    await Promise.all(jobs)
    const height = rows.reduce((n, r) => n + r.height, 0)
    const room = H - TOP - BOTTOM
    if (y - height < BOTTOM && (height <= room || y < BOTTOM + 130)) newPage()
    let top = y; const x = LEFT + NUMBER
    const margin = (from: number, to: number) => page.drawLine({ start: { x: W - RIGHT - MARKS, y: from }, end: { x: W - RIGHT - MARKS, y: to }, thickness: 0.6, color: GREY })
    page.drawText(String(index + 1), { x: LEFT, y: y - SIZE * 0.95, size: SIZE, font: bold })
    for (const r of rows) {
      if (y - r.height < BOTTOM) { margin(top, y); newPage(); top = y }
      r.draw(page, x, y); y -= r.height
    }
    margin(top, y)
    const label = `[${item.marks}]`
    page.drawText(label, { x: W - RIGHT - bold.widthOfTextAtSize(label, SIZE), y: Math.min(y + 4, top - SIZE * 0.95), size: SIZE, font: bold })
    y -= 12
    if (index < paper.items.length - 1 && y > BOTTOM + 30) { page.drawLine({ start: { x: LEFT, y }, end: { x: W - RIGHT, y }, thickness: 0.5, color: GREY }); y -= 14 } else y -= 8
  }
  const pages = pdf.getPages()
  pages.forEach((p, i) => {
    const right = `Page ${i + 1} of ${pages.length}`
    p.drawText('Artemis practice paper', { x: LEFT, y: 30, size: 8.5, font: regular, color: rgb(0.35, 0.35, 0.35) })
    p.drawText(right, { x: W - RIGHT - regular.widthOfTextAtSize(right, 8.5), y: 30, size: 8.5, font: regular, color: rgb(0.35, 0.35, 0.35) })
  })
  return pdf.save()
}
