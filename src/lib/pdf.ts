import * as pdfjs from 'pdfjs-dist'
import worker from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { degrees, LineCapStyle, PDFDocument, rgb, StandardFonts } from 'pdf-lib'
import { run, supabase } from './supabase'
import type { Doc } from './types'
import type { PageWords } from './split'

pdfjs.GlobalWorkerOptions.workerSrc = worker
export type Pdf = pdfjs.PDFDocumentProxy

export const openPdf = (bytes: Uint8Array) => pdfjs.getDocument({ data: bytes.slice() }).promise
export async function fetchDoc(doc: Pick<Doc, 'path'>): Promise<Uint8Array> {
  const blob = await run(supabase.storage.from('library').download(doc.path) as unknown as PromiseLike<{ data: Blob | null; error: { message: string } | null }>)
  return new Uint8Array(await blob.arrayBuffer())
}

export async function readWords(pdf: Pdf): Promise<PageWords[]> {
  const out: PageWords[] = []
  for (let i = 1; i <= pdf.numPages; i++) {
    const page = await pdf.getPage(i)
    const view = page.getViewport({ scale: 1 })
    const content = await page.getTextContent()
    out.push({
      width: view.width, height: view.height,
      words: content.items.flatMap((item) => {
        if (!('str' in item)) return []
        const [x, y] = view.convertToViewportPoint(item.transform[4], item.transform[5]) as [number, number]
        return [{ text: item.str, x, y }]
      }),
    })
  }
  return out
}

/** Marks are stored as shares of the page, so they fit any screen size. */
export type Ink =
  | { type: 'pen' | 'marker'; color: string; width: number; points: [number, number][] }
  | { type: 'text'; color: string; size: number; x: number; y: number; text: string }
export interface PagePlan { source: number; turn: number; ink: Ink[] }

const colour = (hex: string) => rgb(parseInt(hex.slice(1, 3), 16) / 255, parseInt(hex.slice(3, 5), 16) / 255, parseInt(hex.slice(5, 7), 16) / 255)

/** Builds a new PDF with pages in the planned order and every mark drawn in. */
export async function buildPdf(bytes: Uint8Array, plan: PagePlan[]): Promise<Uint8Array> {
  const from = await PDFDocument.load(bytes, { ignoreEncryption: true })
  const to = await PDFDocument.create()
  const font = await to.embedFont(StandardFonts.Helvetica)
  const pages = await to.copyPages(from, plan.map((p) => p.source))
  pages.forEach((page, i) => {
    to.addPage(page)
    const box = page.getCropBox()
    const base = ((page.getRotation().angle % 360) + 360) % 360
    // Turns a point on the page as shown on screen into the page's own coordinates.
    const place = (u: number, v: number): [number, number] => {
      const [a, b] = base === 90 ? [v, u] : base === 180 ? [1 - u, v] : base === 270 ? [1 - v, 1 - u] : [u, 1 - v]
      return [box.x + a * box.width, box.y + b * box.height]
    }
    const shown = base % 180 ? box.height : box.width
    for (const ink of plan[i].ink) {
      if (ink.type === 'text') {
        const fontSize = ink.size * shown
        const text = ink.text.replace(/[^\x20-\x7E\xA0-\xFF\n]/g, '?')
        text.split('\n').forEach((line, n) => {
          const [x, y] = place(ink.x, ink.y + (n * 1.25 * fontSize) / (base % 180 ? box.width : box.height))
          page.drawText(line, { x, y, size: fontSize, font, color: colour(ink.color), rotate: degrees(base) })
        })
        continue
      }
      const points = ink.points.length === 1 ? [ink.points[0], ink.points[0]] : ink.points
      for (let k = 1; k < points.length; k++) {
        const [x1, y1] = place(...points[k - 1]); const [x2, y2] = place(...points[k])
        page.drawLine({
          start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, thickness: ink.width * shown, color: colour(ink.color),
          opacity: ink.type === 'marker' ? 0.35 : 1, lineCap: ink.type === 'marker' ? LineCapStyle.Butt : LineCapStyle.Round,
        })
      }
    }
    page.setRotation(degrees((base + plan[i].turn) % 360))
  })
  return to.save()
}
