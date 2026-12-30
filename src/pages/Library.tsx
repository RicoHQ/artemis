import { ArrowUpFromLine, Download, FileText, Trash2 } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { all, getSubjects, useLoad } from '../lib/data'
import { fetchDoc } from '../lib/pdf'
import { run, supabase } from '../lib/supabase'
import type { Doc, DocKind, Subject } from '../lib/types'
import { boardName, levelName, plural, readFilename, safeName, saveBlob, size } from '../lib/util'
import { Empty, Field, Head, Loaded, Modal, useBusy, useTalk } from '../ui/bits'

export const kinds: Record<DocKind, string> = { qp: 'Question paper', ms: 'Mark scheme', insert: 'Insert', notes: 'Notes', other: 'Other' }
const LIMIT = 25 * 1024 * 1024
const label = (s: Subject) => `${s.name} ${s.codes[0]?.code ?? ''} (${boardName[s.board]} ${levelName(s)})`

export default function Library() {
  const uid = useAuth().session!.user.id
  const [params, setParams] = useSearchParams()
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [editing, setEditing] = useState<Doc | null>(null)
  const [progress, setProgress] = useState('')
  const [over, setOver] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const [busy, act] = useBusy()
  const { say, ask } = useTalk()
  const f = { subject: params.get('subject') ?? '', year: params.get('year') ?? '', kind: params.get('kind') ?? '', topic: params.get('topic') ?? '' }
  const set = (k: string, v: string) => { setPicked(new Set()); setParams((p) => { if (v) p.set(k, v); else p.delete(k); return p }, { replace: true }) }
  const state = useLoad(async () => {
    const [subjects, docs] = await Promise.all([getSubjects(), all<Doc>((a, b) => supabase.from('documents').select('*').order('created_at', { ascending: false }).order('id').range(a, b))])
    return { subjects, docs }
  }, [uid])
  const byId = useMemo(() => new Map((state.data?.subjects ?? []).map((s) => [s.id, s])), [state.data])

  const upload = (files: File[]) => act(async () => {
    const subjects = state.data?.subjects ?? (await getSubjects())
    let added = 0; const failed: string[] = []
    for (const [i, item] of files.entries()) {
      setProgress(`Uploading ${i + 1} of ${files.length}`)
      try {
        if (item.type !== 'application/pdf' && !/\.pdf$/i.test(item.name)) throw new Error('is not a PDF')
        if (item.size > LIMIT) throw new Error('is over 25 MB')
        const info = readFilename(item.name)
        const subject = subjects.find((s) => s.codes.some((c) => c.code === info.code)) ?? (f.subject ? byId.get(f.subject) : undefined)
        const path = `${uid}/${crypto.randomUUID()}.pdf`
        await run(supabase.storage.from('library').upload(path, item, { contentType: 'application/pdf' }) as never)
        try {
          await run(supabase.from('documents').insert({
            title: item.name.replace(/\.pdf$/i, '').slice(0, 200), kind: info.kind, subject_id: subject?.id ?? null, year: info.year ?? null,
            series: info.series ?? null, paper: info.paper ?? null, path, size_bytes: item.size,
          }))
        } catch (e) { await supabase.storage.from('library').remove([path]); throw e }
        added++
      } catch (e) { failed.push(`${item.name}: ${e instanceof Error ? e.message : 'failed'}`) }
    }
    setProgress('')
    if (added) { say(`${plural(added, 'file')} added`); await pairUp(); await state.reload() }
    if (failed.length) say(`Not added: ${failed.slice(0, 3).join('; ')}${failed.length > 3 ? ` and ${failed.length - 3} more` : ''}`, true)
    if (file.current) file.current.value = ''
  })
  /** Links each question paper to the mark scheme with the same subject, year, series and paper. */
  async function pairUp() {
    const docs = await all<Doc>((a, b) => supabase.from('documents').select('*').order('id').range(a, b))
    for (const q of docs.filter((d) => d.kind === 'qp' && !d.pair_id && d.subject_id && d.year && d.paper)) {
      const m = docs.find((d) => d.kind === 'ms' && d.subject_id === q.subject_id && d.year === q.year && d.series === q.series && d.paper === q.paper)
      if (m) await run(supabase.from('documents').update({ pair_id: m.id }).eq('id', q.id))
    }
  }
  const zip = (docs: Doc[]) => act(async () => {
    const { default: JSZip } = await import('jszip')
    const out = new JSZip(); const used = new Set<string>()
    for (const [i, d] of docs.entries()) {
      setProgress(`Getting ${i + 1} of ${docs.length}`)
      const s = d.subject_id ? byId.get(d.subject_id) : undefined
      const folder = [s ? safeName(`${s.name} ${s.codes[0]?.code ?? ''}`) : 'No subject', d.year ? String(d.year) : 'No year', d.topic ? safeName(d.topic) : ''].filter(Boolean).join('/')
      let name = `${folder}/${safeName(d.title)}.pdf`
      for (let n = 2; used.has(name.toLowerCase()); n++) name = `${folder}/${safeName(d.title)} (${n}).pdf`
      used.add(name.toLowerCase())
      out.file(name, await fetchDoc(d))
    }
    setProgress('Making the zip')
    saveBlob(await out.generateAsync({ type: 'blob' }), 'Artemis papers.zip')
    setProgress('')
  }).finally(() => setProgress(''))
  const remove = async (docs: Doc[]) => {
    if (!(await ask({ title: `Delete ${plural(docs.length, 'file')}?`, text: 'This removes the files and their split questions for good.', action: 'Delete' }))) return
    await act(async () => {
      await run(supabase.storage.from('library').remove(docs.map((d) => d.path)) as never)
      await run(supabase.from('documents').delete().in('id', docs.map((d) => d.id)))
      setPicked(new Set()); say('Deleted'); await state.reload()
    })
  }
  return (
    <div className="page">
      <Head title="Library" actions={<button className="btn primary" disabled={busy} onClick={() => file.current?.click()}><ArrowUpFromLine size={19} aria-hidden />Add PDFs</button>}>Your own papers, visible only to you. Names like 0625_s23_qp_42.pdf are sorted for you.</Head>
      <input ref={file} type="file" accept="application/pdf,.pdf" multiple hidden onChange={(e) => { const list = [...(e.target.files ?? [])]; if (list.length) void upload(list) }} />
      {progress && <p className="notice" role="status">{progress}…</p>}
      <Loaded state={state}>{({ docs, subjects }) => {
        const years = [...new Set(docs.map((d) => d.year).filter(Boolean))].sort((a, b) => b! - a!)
        const topics = [...new Set(docs.map((d) => d.topic).filter(Boolean))].sort() as string[]
        const used = subjects.filter((s) => s.id === f.subject || docs.some((d) => d.subject_id === s.id))
        const shown = docs.filter((d) => (!f.subject || d.subject_id === f.subject) && (!f.year || String(d.year) === f.year) && (!f.kind || d.kind === f.kind) && (!f.topic || d.topic === f.topic))
        const chosen = shown.filter((d) => picked.has(d.id))
        return <>
          <div className={`drop ${over ? 'over' : ''}`} onDragOver={(e) => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)}
            onDrop={(e) => { e.preventDefault(); setOver(false); const list = [...e.dataTransfer.files]; if (list.length) void upload(list) }}>
            <span className="muted">Drop PDFs here, or use Add PDFs. Up to 25 MB each.</span>
          </div>
          {docs.length > 0 && <div className="filters">
            <Field label="Subject"><select value={f.subject} onChange={(e) => set('subject', e.target.value)}><option value="">All</option>{used.map((s) => <option key={s.id} value={s.id}>{label(s)}</option>)}</select></Field>
            <Field label="Year"><select value={f.year} onChange={(e) => set('year', e.target.value)}><option value="">All</option>{years.map((y) => <option key={y}>{y}</option>)}</select></Field>
            <Field label="Type"><select value={f.kind} onChange={(e) => set('kind', e.target.value)}><option value="">All</option>{Object.entries(kinds).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
            <Field label="Topic"><select value={f.topic} onChange={(e) => set('topic', e.target.value)}><option value="">All</option>{topics.map((t) => <option key={t}>{t}</option>)}</select></Field>
          </div>}
          {shown.length > 0 && <div className="row between">
            <label className="row"><input type="checkbox" checked={chosen.length === shown.length} onChange={(e) => setPicked(e.target.checked ? new Set(shown.map((d) => d.id)) : new Set())} /><span>{chosen.length ? `${chosen.length} selected` : plural(shown.length, 'file')}</span></label>
            <div className="row">
              <button className="btn" disabled={busy} onClick={() => zip(chosen.length ? chosen : shown)}><Download size={18} aria-hidden />{chosen.length ? 'Download selected' : 'Download all shown'}</button>
              {chosen.length > 0 && <button className="btn danger" disabled={busy} onClick={() => remove(chosen)}><Trash2 size={18} aria-hidden />Delete</button>}
            </div>
          </div>}
          {shown.length === 0
            ? <div className="panel"><Empty title={docs.length ? 'No files match these filters' : 'Your library is empty'}><p>{docs.length ? 'Clear a filter to see more.' : 'Add a question paper and its mark scheme, and Artemis lines them up question by question.'}</p></Empty></div>
            : <ul className="list">{shown.map((d) => {
              const s = d.subject_id ? byId.get(d.subject_id) : undefined
              return <li key={d.id} className="line">
                <input type="checkbox" aria-label={`Select ${d.title}`} checked={picked.has(d.id)} onChange={(e) => setPicked((p) => { const n = new Set(p); if (e.target.checked) n.add(d.id); else n.delete(d.id); return n })} />
                <Link className="grow row" style={{ color: 'inherit', textDecoration: 'none', flexWrap: 'nowrap' }} to={`/library/${d.id}`}>
                  <FileText size={22} aria-hidden color="var(--muted)" style={{ flex: 'none' }} />
                  <span className="grow"><b style={{ overflowWrap: 'anywhere' }}>{d.title}</b><span className="muted small" style={{ display: 'block' }}>{[s?.name, d.series && d.year ? `${d.series} ${d.year}` : d.year, d.topic, kinds[d.kind], size(d.size_bytes)].filter(Boolean).join(', ')}</span></span>
                </Link>
                <button className="btn quiet" onClick={() => setEditing(d)}>Edit</button>
              </li>
            })}</ul>}
          <Modal open={!!editing} onClose={() => setEditing(null)} title="File details">{editing && <Details doc={editing} docs={docs} subjects={subjects} done={() => { setEditing(null); void state.reload() }} />}</Modal>
        </>
      }}</Loaded>
    </div>
  )
}
function Details({ doc, docs, subjects, done }: { doc: Doc; docs: Doc[]; subjects: Subject[]; done: () => void }) {
  const [d, setD] = useState(doc)
  const [busy, act] = useBusy()
  const put = (v: Partial<Doc>) => setD({ ...d, ...v })
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); void act(async () => {
      await run(supabase.from('documents').update({ title: d.title.trim(), kind: d.kind, subject_id: d.subject_id, year: d.year, series: d.series || null, paper: d.paper || null, topic: d.topic?.trim() || null, pair_id: d.kind === 'qp' ? d.pair_id : null }).eq('id', d.id)); done()
    }) }}>
      <Field label="Name"><input required maxLength={200} value={d.title} onChange={(e) => put({ title: e.target.value })} /></Field>
      <Field label="Subject"><select value={d.subject_id ?? ''} onChange={(e) => put({ subject_id: e.target.value || null })}><option value="">None</option>{subjects.map((s) => <option key={s.id} value={s.id}>{label(s)}</option>)}</select></Field>
      <div className="filters">
        <Field label="Type"><select value={d.kind} onChange={(e) => put({ kind: e.target.value as DocKind })}>{Object.entries(kinds).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <Field label="Year"><input type="number" min={1980} max={2100} value={d.year ?? ''} onChange={(e) => put({ year: e.target.value ? Number(e.target.value) : null })} /></Field>
        <Field label="Series"><input maxLength={40} value={d.series ?? ''} onChange={(e) => put({ series: e.target.value })} /></Field>
        <Field label="Paper"><input maxLength={20} value={d.paper ?? ''} onChange={(e) => put({ paper: e.target.value })} /></Field>
      </div>
      <Field label="Topic"><input maxLength={120} value={d.topic ?? ''} onChange={(e) => put({ topic: e.target.value })} /></Field>
      {d.kind === 'qp' && <Field label="Mark scheme"><select value={d.pair_id ?? ''} onChange={(e) => put({ pair_id: e.target.value || null })}><option value="">Not linked</option>{docs.filter((x) => x.kind === 'ms').map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}</select></Field>}
      <div className="row" style={{ justifyContent: 'flex-end' }}><button className="btn primary" disabled={busy}>Save details</button></div>
    </form>
  )
}
