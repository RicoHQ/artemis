import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { getCounts, getSubjects, getTopics, useLoad } from '../lib/data'
import { boardName, levelName, plural } from '../lib/util'
import { Empty, Head, Loaded, Segments } from '../ui/bits'

export default function Subjects() {
  const [params, setParams] = useSearchParams()
  const board = (params.get('board') ?? 'all') as 'all' | 'cambridge' | 'edexcel'
  const level = (params.get('level') ?? 'all') as 'all' | 'igcse' | 'as-a'
  const [text, setText] = useState('')
  const set = (k: string, v: string) => setParams((p) => { if (v === 'all') p.delete(k); else p.set(k, v); return p }, { replace: true })
  const state = useLoad(async () => {
    const [subjects, topics, counts] = await Promise.all([getSubjects(), getTopics(), getCounts()])
    const perFamily: Record<string, number> = {}
    for (const t of topics) for (const l of ['igcse', 'as-a']) perFamily[`${t.family}:${l}`] = (perFamily[`${t.family}:${l}`] ?? 0) + (counts[`${t.id}:${l}`] ?? 0)
    return { subjects, perFamily }
  }, [])
  const words = useMemo(() => text.toLowerCase().split(/\s+/).filter(Boolean), [text])
  return (
    <div className="page">
      <Head title="Subjects">Every current IGCSE, AS and A Level subject from Cambridge and Edexcel, with links to the official papers.</Head>
      <div className="stack tight">
        <input type="search" aria-label="Search subjects" placeholder="Search by name or code, such as physics or 0625" value={text} onChange={(e) => setText(e.target.value)} />
        <div className="row">
          <Segments label="Exam board" value={board} onChange={(v) => set('board', v)} options={[['all', 'Both boards'], ['cambridge', 'Cambridge'], ['edexcel', 'Edexcel']]} />
          <Segments label="Level" value={level} onChange={(v) => set('level', v)} options={[['all', 'All levels'], ['igcse', 'IGCSE'], ['as-a', 'AS and A Level']]} />
        </div>
      </div>
      <Loaded state={state}>{({ subjects, perFamily }) => {
        const shown = subjects.filter((s) => (board === 'all' || s.board === board) && (level === 'all' || s.level === level)
          && words.every((w) => `${s.name} ${s.codes.map((c) => c.code).join(' ')} ${boardName[s.board]} ${levelName(s)}`.toLowerCase().includes(w)))
        return shown.length === 0
          ? <div className="panel"><Empty title={subjects.length ? 'No subject matches' : 'The subject list is empty'}><p>{subjects.length ? 'Try a shorter word, or the four-digit code.' : 'The site owner still needs to load it in Settings.'}</p></Empty></div>
          : <section className="stack tight"><p className="muted" aria-live="polite">{plural(shown.length, 'subject')}</p>
            <ul className="list">{shown.map((s) => (
              <li key={s.id}><Link className="line" to={`/subjects/${s.id}`}>
                <span className="code">{s.codes[0]?.code}</span>
                <span className="grow"><b>{s.name}</b><span className="muted small" style={{ display: 'block' }}>{boardName[s.board]} {levelName(s)}{s.offered && s.offered !== 'AS and A Level' ? `, ${s.offered}` : ''}</span></span>
                {perFamily[`${s.family}:${s.level}`] ? <span className="tag num">{plural(perFamily[`${s.family}:${s.level}`], 'question')}</span> : null}
              </Link></li>))}
            </ul></section>
      }}</Loaded>
    </div>
  )
}
