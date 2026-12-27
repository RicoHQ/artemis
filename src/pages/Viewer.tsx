import { ArrowDown, ArrowUp, Download, Eraser, Highlighter, Minus, PenLine, Plus, RotateCw, Save, Trash2, Type, Undo2 } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { useLoad } from '../lib/data'
import { buildPdf, fetchDoc, openPdf, readWords, type Ink, type PagePlan, type Pdf } from '../lib/pdf'
import { splitQuestions } from '../lib/split'
import { run, supabase } from '../lib/supabase'
import type { Doc, DocQuestion, Region } from '../lib/types'
import { plural, safeName, saveBlob } from '../lib/util'
import { Empty, Field, Head, Loaded, Modal, Segments, Spinner, useBusy, useTalk } from '../ui/bits'

export default function Viewer() {
  const { id = '' } = useParams()
  const [mode, setMode] = useState<'read' | 'questions'>('read')
  const state = useLoad(async () => {
    const doc = (await run(supabase.from('documents').select('*').eq('id', id).maybeSingle())) as Doc | null
    if (!doc) return null
    const pair = doc.pair_id ? (await run(supabase.from('documents').select('*').eq('id', doc.pair_id).maybeSingle())) as Doc | null : null
    const bytes = await fetchDoc(doc)
    return { doc, pair, bytes, pdf: await openPdf(bytes) }
  }, [id])
  return (
    <Loaded state={state}>{(d) => !d ? <Empty title="File not found"><Link className="btn" to="/library">Back to library</Link></Empty> : (
      <div className="page wide">
        <Head title={d.doc.title} actions={<Link className="btn" to="/library">Library</Link>} />
        {d.doc.kind === 'qp' && <Segments label="View" value={mode} onChange={setMode} options={[['read', 'Read and edit'], ['questions', 'Question by question']]} />}
        {mode === 'read' ? <Editor key={d.doc.id + d.doc.size_bytes} doc={d.doc} bytes={d.bytes} pdf={d.pdf} saved={state.reload} /> : <Questions doc={d.doc} pdf={d.pdf} pair={d.pair} />}
      </div>
    )}</Loaded>
  )
}

/** Draws one PDF page when it scrolls near the screen. */
export function PageCanvas({ pdf, page, turn = 0, onRatio }: { pdf: Pdf; page: number; turn?: number; onRatio?: (r: number) => void }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const [near, setNear] = useState(false)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const el = ref.current!
    const see = new IntersectionObserver(([e]) => { if (e.isIntersecting) setNear(true) }, { rootMargin: '900px' })
    const fit = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width / 40) * 40))
    see.observe(el); fit.observe(el)
    return () => { see.disconnect(); fit.disconnect() }
  }, [])
  useEffect(() => {
    let stop = () => {}
    let live = true
    void pdf.getPage(page).then((p) => {
      if (!live || !ref.current) return
      const canvas = ref.current
      const base = p.getViewport({ scale: 1, rotation: (p.rotate + turn) % 360 })
      onRatio?.(base.height / base.width)
      canvas.style.aspectRatio = `${base.width} / ${base.height}`
      if (!near || !width) return
      const view = p.getViewport({ scale: Math.min(3, ((width || 600) / base.width) * Math.min(2, devicePixelRatio || 1)), rotation: (p.rotate + turn) % 360 })
      const buffer = document.createElement('canvas')
      buffer.width = view.width; buffer.height = view.height
      const task = p.render({ canvas: buffer, viewport: view })
      stop = () => task.cancel()
      task.promise.then(() => { if (!live) return; canvas.width = buffer.width; canvas.height = buffer.height; canvas.getContext('2d')!.drawImage(buffer, 0, 0) }).catch(() => {})
    })
    return () => { live = false; stop() }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pdf, page, turn, near, width])
  return <canvas ref={ref} style={{ width: '100%', aspectRatio: '595 / 842' }} role="img" aria-label={`Page ${page}`} />
}

type Tool = 'none' | 'pen' | 'marker' | 'text' | 'erase'
const colours = ['#b3263a', '#1b3f9c', '#1c7350', '#111111']
function Editor({ doc, bytes, pdf, saved }: { doc: Doc; bytes: Uint8Array; pdf: Pdf; saved: () => void }) {
  const uid = useAuth().session!.user.id
  const fresh = useCallback((): PagePlan[] => Array.from({ length: pdf.numPages }, (_, i) => ({ source: i, turn: 0, ink: [] })), [pdf])
  const [plan, setPlan] = useState<PagePlan[]>(fresh)
  const [past, setPast] = useState<PagePlan[][]>([])
  const [tool, setTool] = useState<Tool>('none')
  const [colour, setColour] = useState(colours[0])
  const [zoom, setZoom] = useState(1)
  const [typing, setTyping] = useState<{ page: number; x: number; y: number } | null>(null)
  const [words, setWords] = useState('')
  const [busy, act] = useBusy()
  const { say, ask } = useTalk()
  const dirty = past.length > 0
  const change = (next: PagePlan[]) => { setPast((p) => [...p.slice(-60), plan]); setPlan(next) }
  const undo = () => { const last = past[past.length - 1]; if (last) { setPlan(last); setPast(past.slice(0, -1)) } }
  const page = (i: number, v: Partial<PagePlan>) => change(plan.map((p, j) => (j === i ? { ...p, ...v } : p)))
  const move = (i: number, by: number) => { const n = [...plan]; [n[i], n[i + by]] = [n[i + by], n[i]]; change(n) }
  useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    addEventListener('beforeunload', warn)
    return () => removeEventListener('beforeunload', warn)
  }, [dirty])

  const store = (copy: boolean) => act(async () => {
    const out = await buildPdf(bytes, plan)
    const path = `${uid}/${crypto.randomUUID()}.pdf`
    await run(supabase.storage.from('library').upload(path, new Blob([out as BlobPart], { type: 'application/pdf' }), { contentType: 'application/pdf' }) as never)
    if (copy) {
      const { id: _id, owner_id: _o, created_at: _c, pair_id: _p, ...rest } = doc
      await run(supabase.from('documents').insert({ ...rest, title: `${doc.title} (edited)`.slice(0, 200), path, size_bytes: out.length }))
      say('Copy saved to your library'); setPast([])
    } else {
      await run(supabase.from('documents').update({ path, size_bytes: out.length }).eq('id', doc.id))
      await run(supabase.from('document_questions').delete().eq('document_id', doc.id))
      await supabase.storage.from('library').remove([doc.path])
      say('Changes saved'); saved()
    }
  })
  const toolButton = (t: Tool, name: string, Icon: typeof PenLine) => <button className="btn icon" aria-label={name} title={name} aria-pressed={tool === t} onClick={() => setTool(tool === t ? 'none' : t)}><Icon size={20} /></button>
  return (
    <div className="viewer">
      <div className="tools" role="toolbar" aria-label="Edit">
        {toolButton('pen', 'Pen', PenLine)}{toolButton('marker', 'Highlighter', Highlighter)}{toolButton('text', 'Add text', Type)}{toolButton('erase', 'Eraser', Eraser)}
        {(tool === 'pen' || tool === 'text') && colours.map((c, i) => <button key={c} className="btn icon" aria-label={['Red', 'Blue', 'Green', 'Black'][i]} aria-pressed={colour === c} onClick={() => setColour(c)}><span style={{ width: 18, height: 18, borderRadius: 99, background: c, border: '1px solid var(--line)' }} /></button>)}
        <button className="btn icon" aria-label="Undo" title="Undo" disabled={!dirty} onClick={undo}><Undo2 size={20} /></button>
        <button className="btn icon" aria-label="Zoom out" title="Zoom out" disabled={zoom <= 0.5} onClick={() => setZoom((z) => Math.max(0.5, z - 0.25))}><Minus size={20} /></button>
        <button className="btn icon" aria-label="Zoom in" title="Zoom in" disabled={zoom >= 2.5} onClick={() => setZoom((z) => Math.min(2.5, z + 0.25))}><Plus size={20} /></button>
        <span className="grow" />
        <button className="btn" disabled={busy} onClick={() => act(async () => saveBlob(new Blob([(dirty ? await buildPdf(bytes, plan) : bytes) as BlobPart], { type: 'application/pdf' }), `${safeName(doc.title)}.pdf`))}><Download size={18} aria-hidden />Download</button>
        {dirty && <><button className="btn" disabled={busy} onClick={() => store(true)}>Save a copy</button>
          <button className="btn primary" disabled={busy} onClick={async () => { if (await ask({ title: 'Replace this file?', text: 'Your marks and page changes become part of the PDF. Save a copy instead if you want to keep the original.', action: 'Replace' })) void store(false) }}><Save size={18} aria-hidden />Save</button></>}
      </div>
      <div className="scroll">
        {plan.map((p, i) => (
          <div key={`${p.source}-${i}`} style={{ width: `${Math.min(100, 74 * zoom)}%`, minWidth: `min(100%, ${46 * zoom}rem)`, maxWidth: `${52 * zoom}rem`, margin: '0 auto' }}>
            <div className="sheetbar">
              <span className="muted small num">Page {i + 1} of {plan.length}</span>
              <button className="btn quiet icon" aria-label={`Move page ${i + 1} up`} disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp size={18} /></button>
              <button className="btn quiet icon" aria-label={`Move page ${i + 1} down`} disabled={i === plan.length - 1} onClick={() => move(i, 1)}><ArrowDown size={18} /></button>
              <button className="btn quiet icon" aria-label={`Rotate page ${i + 1}`} disabled={p.ink.length > 0} title={p.ink.length ? 'Undo the marks on this page to rotate it' : 'Rotate'} onClick={() => page(i, { turn: (p.turn + 90) % 360 })}><RotateCw size={18} /></button>
              <button className="btn quiet icon" aria-label={`Delete page ${i + 1}`} disabled={plan.length === 1} onClick={() => change(plan.filter((_, j) => j !== i))}><Trash2 size={18} /></button>
            </div>
            <div className="sheet">
              <PageCanvas pdf={pdf} page={p.source + 1} turn={p.turn} />
              <InkLayer ink={p.ink} tool={p.turn ? 'none' : tool} colour={colour} change={(ink) => page(i, { ink })} type={(x, y) => { setWords(''); setTyping({ page: i, x, y }) }} />
            </div>
          </div>
        ))}
      </div>
      <Modal open={!!typing} onClose={() => setTyping(null)} title="Add text">
        <form className="stack" onSubmit={(e) => { e.preventDefault(); if (typing && words.trim()) page(typing.page, { ink: [...plan[typing.page].ink, { type: 'text', color: colour, size: 0.022, x: typing.x, y: typing.y, text: words.trim() }] }); setTyping(null) }}>
          <Field label="Text"><textarea autoFocus value={words} onChange={(e) => setWords(e.target.value)} /></Field>
          <div className="row" style={{ justifyContent: 'flex-end' }}><button className="btn primary">Add text</button></div>
        </form>
      </Modal>
    </div>
  )
}
function InkLayer({ ink, tool, colour, change, type }: { ink: Ink[]; tool: Tool; colour: string; change: (i: Ink[]) => void; type: (x: number, y: number) => void }) {
  const ref = useRef<SVGSVGElement>(null)
  const [box, setBox] = useState({ w: 600, h: 849 })
  const [line, setLine] = useState<[number, number][]>([])
  useEffect(() => {
    const o = new ResizeObserver(([e]) => setBox({ w: e.contentRect.width || 600, h: e.contentRect.height || 849 }))
    o.observe(ref.current!); return () => o.disconnect()
  }, [])
  const at = (e: PointerEvent): [number, number] => { const r = ref.current!.getBoundingClientRect(); return [Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (e.clientY - r.top) / r.height))] }
  const erase = (e: PointerEvent) => {
    const [x, y] = at(e)
    const hit = ink.findLastIndex((k) => k.type === 'text' ? x > k.x - 0.01 && x < k.x + 0.3 && Math.abs(y - k.y) < 0.02 : k.points.some(([a, b]) => Math.hypot(a - x, (b - y) * (box.h / box.w)) < 0.018))
    if (hit >= 0) change(ink.filter((_, i) => i !== hit))
  }
  const path = (p: [number, number][]) => p.map(([x, y], i) => `${i ? 'L' : 'M'}${x * box.w} ${y * box.h}`).join('') + (p.length === 1 ? 'l0.1 0' : '')
  const stroke = (k: Extract<Ink, { points: unknown }>, key: number | string) => <path key={key} d={path(k.points)} fill="none" stroke={k.color} strokeWidth={k.width * box.w} strokeLinecap={k.type === 'marker' ? 'butt' : 'round'} strokeLinejoin="round" opacity={k.type === 'marker' ? 0.35 : 1} />
  const making = { type: tool === 'marker' ? 'marker' : 'pen', color: tool === 'marker' ? '#f5c400' : colour, width: tool === 'marker' ? 0.024 : 0.0035 } as const
  return (
    <svg ref={ref} className={tool === 'none' ? '' : 'draw'} style={tool === 'none' ? { pointerEvents: 'none' } : undefined} aria-hidden
      onPointerDown={(e) => { if (e.button) return; if (tool === 'erase') { erase(e); return } if (tool === 'text') { type(...at(e)); return } e.currentTarget.setPointerCapture(e.pointerId); setLine([at(e)]) }}
      onPointerMove={(e) => { if (tool === 'erase' && e.buttons) erase(e); else if (line.length) setLine((l) => [...l, at(e)]) }}
      onPointerUp={() => { if (line.length) change([...ink, { ...making, points: line }]); setLine([]) }} onPointerCancel={() => setLine([])}>
      {ink.map((k, i) => k.type === 'text'
        ? <text key={i} x={k.x * box.w} y={k.y * box.h} fill={k.color} fontSize={k.size * box.w} fontFamily="Helvetica, Arial, sans-serif">{k.text.split('\n').map((t, n) => <tspan key={n} x={k.x * box.w} dy={n ? '1.25em' : 0}>{t}</tspan>)}</text>
        : stroke(k, i))}
      {line.length > 0 && stroke({ ...making, points: line }, 'new')}
    </svg>
  )
}

function Crop({ pdf, region }: { pdf: Pdf; region: Region }) {
  const [ratio, setRatio] = useState(842 / 595)
  return <div className="crop" style={{ aspectRatio: `1 / ${Math.max(0.02, (region.bottom - region.top) * ratio)}` }}>
    <div style={{ position: 'absolute', left: 0, right: 0, top: 0, transform: `translateY(${-region.top * 100}%)` }}><PageCanvas pdf={pdf} page={region.page} onRatio={setRatio} /></div>
  </div>
}
/** Each question from the paper beside its part of the linked mark scheme. */
function Questions({ doc, pdf, pair }: { doc: Doc; pdf: Pdf; pair: Doc | null }) {
  const [msPdf, setMsPdf] = useState<Pdf | null>(null)
  const [show, setShow] = useState(true)
  const [at, setAt] = useState(0)
  const [busy, act] = useBusy()
  const { say } = useTalk()
  const state = useLoad(async () => {
    const rows = (await run(supabase.from('document_questions').select('*').eq('document_id', doc.id).order('number'))) as DocQuestion[]
    return rows
  }, [doc.id])
  useEffect(() => { let live = true; if (pair) void fetchDoc(pair).then(openPdf).then((p) => { if (live) setMsPdf(p) }).catch(() => say('The mark scheme could not be opened.', true)); return () => { live = false } }, [pair, say])
  const split = () => act(async () => {
    const found = splitQuestions(await readWords(pdf))
    if (!found.length) { say('No question numbers found. This PDF may be a scan without readable text.', true); return }
    const answers = pair ? splitQuestions(await readWords(msPdf ?? (await openPdf(await fetchDoc(pair))))) : []
    await run(supabase.from('document_questions').delete().eq('document_id', doc.id))
    await run(supabase.from('document_questions').insert(found.map((f) => ({ document_id: doc.id, number: f.number, regions: f.regions, ms_regions: answers.find((a) => a.number === f.number)?.regions ?? [] }))))
    setAt(0); say(`${plural(found.length, 'question')} found`); await state.reload()
  })
  const merge = (list: DocQuestion[], i: number) => act(async () => {
    const [a, b] = [list[i - 1], list[i]]
    await run(supabase.from('document_questions').update({ regions: [...a.regions, ...b.regions], ms_regions: [...a.ms_regions, ...b.ms_regions] }).eq('id', a.id))
    await run(supabase.from('document_questions').delete().eq('id', b.id))
    setAt(i - 1); await state.reload()
  })
  return (
    <Loaded state={state}>{(list) => {
      const q = list[Math.min(at, list.length - 1)]
      if (!q) return <div className="panel"><Empty title="Split this paper into questions"><p>{pair ? 'Each question will show beside its mark scheme.' : 'Link a mark scheme first (Library, then Edit) to see answers beside each question.'}</p><button className="btn primary" disabled={busy} onClick={split}>{busy ? 'Reading the paper…' : 'Split into questions'}</button></Empty></div>
      return (
        <div className="stack">
          <div className="chips" role="group" aria-label="Questions">{list.map((x, i) => <button key={x.id} className="chip num" aria-pressed={x.id === q.id} onClick={() => setAt(i)}>{x.number}{x.done ? <span aria-label="done"> ✓</span> : ''}</button>)}</div>
          <div className="row between">
            <h2>Question {q.number}</h2>
            <div className="row">
              <button className="btn" aria-pressed={show} onClick={() => setShow(!show)}>{show ? 'Hide mark scheme' : 'Show mark scheme'}</button>
              <button className="btn" aria-pressed={q.done} disabled={busy} onClick={() => act(async () => { await run(supabase.from('document_questions').update({ done: !q.done }).eq('id', q.id)); state.setData((l) => l.map((x) => (x.id === q.id ? { ...x, done: !q.done } : x))) })}>{q.done ? 'Done' : 'Mark as done'}</button>
              {at > 0 && <button className="btn quiet" disabled={busy} onClick={() => merge(list, at)}>Join to question {list[at - 1]?.number}</button>}
              <button className="btn quiet" disabled={busy} onClick={split}>Split again</button>
            </div>
          </div>
          <div className={show ? 'halves' : ''}>
            <div className="stack tight">{show && <h3>Question</h3>}<div style={{ border: '1px solid var(--line)' }}>{q.regions.map((r, i) => <Crop key={`${q.id}${i}`} pdf={pdf} region={r} />)}</div></div>
            {show && <div className="stack tight"><h3>Mark scheme</h3>{!pair ? <p className="notice">No mark scheme is linked. Open Library, press Edit on this paper and choose one.</p> : !q.ms_regions.length ? <p className="notice">This question was not found in the mark scheme. <Link to={`/library/${pair.id}`}>Open the whole mark scheme</Link></p> : msPdf ? <div style={{ border: '1px solid var(--line)' }}>{q.ms_regions.map((r, i) => <Crop key={`${q.id}m${i}`} pdf={msPdf} region={r} />)}</div> : <Spinner />}</div>}
          </div>
        </div>
      )
    }}</Loaded>
  )
}
