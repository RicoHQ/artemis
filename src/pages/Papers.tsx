import { Download } from 'lucide-react'
import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { all, useLoad } from '../lib/data'
import { makePdf, pdfName } from '../lib/download'
import { run, supabase } from '../lib/supabase'
import type { Paper, PaperInfo } from '../lib/types'
import { levelsName, plural, saveBlob } from '../lib/util'
import { Empty, Field, Head, Loaded, Segments, useBusy } from '../ui/bits'

export function PaperTabs({ at }: { at: 'ready' | 'mine' }) {
  return <nav className="seg" aria-label="Papers">{([['ready', '/papers', 'Practice papers'], ['mine', '/exams', 'My exams']] as const).map(([k, to, text]) => <Link key={k} to={to} className={k === at ? 'on' : ''} aria-current={k === at ? 'page' : undefined}>{text}</Link>)}</nav>
}
export default function Papers() {
  const [params, setParams] = useSearchParams()
  const family = params.get('family') ?? ''
  const level = (params.get('level') ?? '') as '' | 'igcse' | 'as-a'
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [progress, setProgress] = useState('')
  const [busy, act] = useBusy()
  const set = (k: string, v: string) => { setPicked(new Set()); setParams((p) => { if (v) p.set(k, v); else p.delete(k); return p }, { replace: true }) }
  const state = useLoad(() => all<PaperInfo>((a, b) => supabase.from('papers').select('id,family,levels,number,letter,title,duration_min,total_marks,topics').order('family').order('number').order('letter').order('id').range(a, b)), [])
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
      saveBlob(await out.generateAsync({ type: 'blob' }), 'Artemis practice papers.zip')
    } finally { setProgress('') }
  })
  return (
    <div className="page">
      <Head title="Papers">Original practice papers with mark schemes and worked steps. Read them here, sit them against the clock, or download them as PDFs.</Head>
      <PaperTabs at="ready" />
      <Loaded state={state}>{(papers) => {
        const shown = papers.filter((p) => (!family || p.family === family) && (!level || p.levels.includes(level)))
        const chosen = shown.filter((p) => picked.has(p.id))
        if (!papers.length) return <div className="panel"><Empty title="No practice papers yet"><p>The site owner still needs to load them in Settings.</p></Empty></div>
        return <>
          <div className="row" style={{ alignItems: 'end' }}>
            <div style={{ width: '18rem', maxWidth: '100%' }}><Field label="Subject"><select value={family} onChange={(e) => set('family', e.target.value)}><option value="">All subjects</option>{[...new Set(papers.map((p) => p.family))].map((f) => <option key={f}>{f}</option>)}</select></Field></div>
            <Segments label="Level" value={level} onChange={(v) => set('level', v)} options={[['', 'All levels'], ['igcse', 'IGCSE'], ['as-a', 'AS and A Level']]} />
          </div>
          <div className="row between">
            <label className="row"><input type="checkbox" checked={shown.length > 0 && chosen.length === shown.length} onChange={(e) => setPicked(e.target.checked ? new Set(shown.map((p) => p.id)) : new Set())} /><span aria-live="polite">{progress || (chosen.length ? `${chosen.length} selected` : plural(shown.length, 'paper'))}</span></label>
            <button className="btn" disabled={busy || !shown.length} onClick={() => zip(chosen.length ? chosen : shown)}><Download size={18} aria-hidden />{chosen.length ? 'Download selected' : 'Download all shown'}</button>
          </div>
          {shown.length === 0 ? <div className="panel"><Empty title="No papers match"><p>Try another subject or level.</p></Empty></div>
            : <ul className="list">{shown.map((p) => (
              <li key={p.id} className="line">
                <input type="checkbox" aria-label={`Select ${p.title}, ${levelsName(p.levels)}`} checked={picked.has(p.id)} onChange={(e) => setPicked((s) => { const n = new Set(s); if (e.target.checked) n.add(p.id); else n.delete(p.id); return n })} />
                <Link className="grow" style={{ color: 'inherit', textDecoration: 'none' }} to={`/papers/${p.id}`}><b>{p.title}</b><span className="muted small" style={{ display: 'block' }}>{levelsName(p.levels)}, {p.duration_min} minutes</span></Link>
                <span className="tag num">{plural(p.total_marks, 'mark')}</span>
              </li>))}
            </ul>}
          <p className="muted small">A and B versions of a paper test the same ideas. The B version has different wording or numbers.</p>
        </>
      }}</Loaded>
    </div>
  )
}
