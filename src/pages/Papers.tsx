import { ArrowLeft, Download } from 'lucide-react'
import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { all, getPaperCounts, useLoad } from '../lib/data'
import { makePdf, pdfName } from '../lib/download'
import { run, supabase } from '../lib/supabase'
import type { Paper, PaperInfo } from '../lib/types'
import { levelsName, plural, saveBlob } from '../lib/util'
import { Empty, Field, Head, Loaded, Segments, useBusy } from '../ui/bits'

export function PaperTabs({ at }: { at: 'ready' | 'mine' }) {
  return <nav className="seg" aria-label="Papers">{([['ready', '/papers', 'Practice papers'], ['mine', '/exams', 'My exams']] as const).map(([k, to, text]) => <Link key={k} to={to} className={k === at ? 'on' : ''} aria-current={k === at ? 'page' : undefined}>{text}</Link>)}</nav>
}
export default function Papers() {
  const [params] = useSearchParams()
  const family = params.get('family') ?? ''
  return (
    <div className="page">
      <Head title="Papers">Original practice papers with mark schemes. Read them here, sit them against the clock, or download them as PDFs.</Head>
      <PaperTabs at="ready" />
      {family ? <SubjectPapers key={family} family={family} /> : <Choose />}
    </div>
  )
}

const LEVELS = [['igcse', 'IGCSE'], ['as-a', 'AS and A Level']] as const
function Choose() {
  const [find, setFind] = useState('')
  const state = useLoad(getPaperCounts, [])
  return (
    <Loaded state={state}>{(counts) => {
      const names = Object.keys(counts).sort()
      const shown = names.filter((n) => n.toLowerCase().includes(find.trim().toLowerCase()))
      if (!names.length) return <div className="panel"><Empty title="No practice papers yet"><p>The site owner still needs to load them in Settings.</p></Empty></div>
      return <>
        <div style={{ maxWidth: '24rem' }}><Field label="Find a subject"><input type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Such as physics" /></Field></div>
        {shown.length === 0 ? <div className="panel"><Empty title="No subjects match"><p>Try a shorter word.</p></Empty></div>
          : <ul className="list">{shown.map((n) => (
            <li key={n} className="line" style={{ flexWrap: 'wrap' }}>
              <Link className="grow" style={{ color: 'inherit', textDecoration: 'none', minWidth: '12rem' }} to={`/papers?family=${encodeURIComponent(n)}`}><b>{n}</b></Link>
              <span className="row">{LEVELS.map(([l, text]) => counts[n][l] ? <Link key={l} className="btn" to={`/papers?family=${encodeURIComponent(n)}&level=${l}`} aria-label={`${n}, ${text}, ${plural(counts[n][l], 'paper')}`}>{text}<span className="tag num">{counts[n][l]}</span></Link> : null)}</span>
            </li>))}
          </ul>}
      </>
    }}</Loaded>
  )
}

function SubjectPapers({ family }: { family: string }) {
  const [params, setParams] = useSearchParams()
  const level = (params.get('level') ?? '') as '' | 'igcse' | 'as-a'
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [progress, setProgress] = useState('')
  const [busy, act] = useBusy()
  const setLevel = (v: string) => { setPicked(new Set()); setParams((p) => { if (v) p.set('level', v); else p.delete('level'); return p }, { replace: true }) }
  const state = useLoad(() => all<PaperInfo>((a, b) => supabase.from('papers').select('id,family,levels,number,letter,title,duration_min,total_marks,topics').eq('family', family).order('levels', { ascending: false }).order('number').order('letter').order('id').range(a, b)), [family])
  const zip = (list: PaperInfo[]) => act(async () => {
    try {
      const { default: JSZip } = await import('jszip'); const out = new JSZip()
      for (const [i, info] of list.entries()) {
        setProgress(`Making paper ${i + 1} of ${list.length}`)
        const p = (await run(supabase.from('papers').select('*').eq('id', info.id).single())) as Paper
        const print = { ...p, subtitle: levelsName(p.levels) }
        const folder = `${p.family}/${levelsName(p.levels)}`
        out.file(`${folder}/${pdfName(p.title, 'paper')}`, await makePdf(print, 'paper')); out.file(`${folder}/${pdfName(p.title, 'scheme')}`, await makePdf(print, 'scheme'))
      }
      saveBlob(await out.generateAsync({ type: 'blob' }), `${family} practice papers.zip`)
    } finally { setProgress('') }
  })
  return (
    <>
      <div><Link className="btn quiet" to="/papers"><ArrowLeft size={18} aria-hidden />All subjects</Link></div>
      <Loaded state={state}>{(papers) => {
        const levels = LEVELS.filter(([l]) => papers.some((p) => p.levels.includes(l)))
        const shown = papers.filter((p) => !level || p.levels.includes(level))
        const chosen = shown.filter((p) => picked.has(p.id))
        return <>
          <div className="row between">
            <h2>{family}</h2>
            {levels.length > 1 && <Segments label="Level" value={level} onChange={setLevel} options={[['', 'All levels'], ...levels]} />}
          </div>
          {shown.length === 0 ? <div className="panel"><Empty title="No papers here yet"><p>Choose another subject or level.</p></Empty></div> : <>
            <div className="row between">
              <label className="row"><input type="checkbox" checked={chosen.length === shown.length} onChange={(e) => setPicked(e.target.checked ? new Set(shown.map((p) => p.id)) : new Set())} /><span aria-live="polite">{progress || (chosen.length ? `${chosen.length} selected` : plural(shown.length, 'paper'))}</span></label>
              <button className="btn" disabled={busy} onClick={() => zip(chosen.length ? chosen : shown)}><Download size={18} aria-hidden />{chosen.length ? 'Download selected' : 'Download all shown'}</button>
            </div>
            <ul className="list">{shown.map((p) => (
              <li key={p.id} className="line">
                <input type="checkbox" aria-label={`Select ${p.title}, ${levelsName(p.levels)}`} checked={picked.has(p.id)} onChange={(e) => setPicked((s) => { const n = new Set(s); if (e.target.checked) n.add(p.id); else n.delete(p.id); return n })} />
                <Link className="grow" style={{ color: 'inherit', textDecoration: 'none' }} to={`/papers/${p.id}`}><b>{p.title}</b><span className="muted small" style={{ display: 'block' }}>{levelsName(p.levels)}, {p.duration_min} minutes</span></Link>
                <span className="tag num">{plural(p.total_marks, 'mark')}</span>
              </li>))}
            </ul>
            <p className="muted small">Every paper has different questions. Some types of question come back with new numbers or wording, as they do in real exams.</p>
          </>}
        </>
      }}</Loaded>
    </>
  )
}
