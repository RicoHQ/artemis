import bold from '../assets/paper-Bold.ttf?url'
import regular from '../assets/paper-Regular.ttf?url'
import type { PrintMode, PrintPaper } from './paperPdf'
import { safeName, saveBlob } from './util'

let fonts: Promise<{ regular: Uint8Array; bold: Uint8Array }> | null = null
const bytes = async (url: string) => {
  const r = await fetch(url)
  if (!r.ok) throw new Error('The PDF font could not be downloaded. Check your connection and try again.')
  return new Uint8Array(await r.arrayBuffer())
}
/** The PDF maker is large, so it is only fetched the first time someone needs it. */
export async function makePdf(paper: PrintPaper, mode: PrintMode): Promise<Uint8Array> {
  fonts ??= Promise.all([bytes(regular), bytes(bold)]).then(([r, b]) => ({ regular: r, bold: b }))
  fonts.catch(() => { fonts = null })
  const [{ paperPdf }, files] = await Promise.all([import('./paperPdf'), fonts])
  return paperPdf(paper, mode, files)
}
export const pdfName = (title: string, mode: PrintMode) => `${safeName(title)}${mode === 'scheme' ? ' mark scheme' : ''}.pdf`
export async function downloadPdf(paper: PrintPaper, mode: PrintMode) {
  saveBlob(new Blob([(await makePdf(paper, mode)) as BlobPart], { type: 'application/pdf' }), pdfName(paper.title, mode))
}
