import { Sparkles } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { aiMarker } from '../lib/ai'
import { useAuth } from '../lib/auth'
import { useLoad } from '../lib/data'
import { run, supabase } from '../lib/supabase'
import type { Attempt, Exam, ExamItem, ExamKey, Mark, Profile } from '../lib/types'
import { gradeFor, plural } from '../lib/util'
import { Empty, Field, Head, Loaded, Rich, useBusy, useTalk } from '../ui/bits'
import { letters, Options, PaperQuestion, Scheme, showAnswer, Steps } from '../ui/Question'

type Draft = Omit<Mark, 'attempt_id'>

export default function Marking() {
  const { id = '' } = useParams()
  const uid = useAuth().session!.user.id
  const state = useLoad(async () => {
    const attempt = (await run(supabase.from('attempts').select('*').eq('id', id).maybeSingle())) as Attempt | null
    if (!attempt) return null
    const [exam, items, marks, people] = await Promise.all([
      run(supabase.from('exams').select('*').eq('id', attempt.exam_id).single()) as Promise<Exam>,
      run(supabase.from('exam_items').select('*').eq('exam_id', attempt.exam_id).order('position')) as Promise<ExamItem[]>,
      run(supabase.from('attempt_marks').select('*').eq('attempt_id', id)) as Promise<Mark[]>,
      run(supabase.from('profiles').select('id,email,display_name,wants_teacher').eq('id', attempt.user_id)) as Promise<Profile[]>,
    ])
    const keys = (await run(supabase.from('exam_keys').select('*').in('item_id', items.map((i) => i.id)))) as ExamKey[]
    const marker = attempt.status !== 'in_progress' && (attempt.assignment_id ? attempt.user_id !== uid : attempt.user_id === uid)
    return { attempt, exam, items, marks, keys, marker, student: people[0] }
  }, [id, uid])
  return <Loaded state={state}>{(d) => !d ? <Empty title="Work not found"><Link className="btn" to="/">Go home</Link></Empty>
    : d.attempt.status === 'in_progress' ? <Empty title="This exam is still going"><p>It can be marked once it is handed in.</p></Empty>
      : d.attempt.status === 'submitted' && !d.marker ? <Empty title="Handed in"><p>You'll see your marks and the mark scheme once your teacher returns it.</p><Link className="btn" to="/">Go home</Link></Empty>
        : <Sheet key={d.attempt.id + d.attempt.status} {...d} reload={state.reload} />}</Loaded>
}

function Sheet({ attempt, exam, items, marks, keys, marker, student, reload }: { attempt: Attempt; exam: Exam; items: ExamItem[]; marks: Mark[]; keys: ExamKey[]; marker: boolean; student?: Profile; reload: () => Promise<void> }) {
  const returned = attempt.status === 'returned'
  const [editing, setEditing] = useState(!returned && marker)
  const [draft, setDraft] = useState<Record<string, Draft>>(() => Object.fromEntries(items.map((i) => {
    const m = marks.find((x) => x.item_id === i.id); const k = keys.find((x) => x.item_id === i.id)
    return [i.id, { item_id: i.id, awarded: Number(m?.awarded ?? 0), points: m?.points?.length ? m.points : (k?.mark_scheme ?? []).map(() => false), comment: m?.comment ?? '', source: m?.source ?? 'teacher' }]
  })))
  const [feedback, setFeedback] = useState(attempt.feedback)
  const [busy, act] = useBusy()
  const { say } = useTalk()
  const total = items.reduce((n, i) => n + Math.min(i.marks, draft[i.id].awarded), 0)
  const percent = (total / Math.max(1, attempt.max_marks)) * 100
  const grade = gradeFor(percent, exam.boundaries)
  const put = (id: string, v: Partial<Draft>) => setDraft((d) => ({ ...d, [id]: { ...d[id], source: 'teacher', ...v } }))
  const tick = (item: ExamItem, k: ExamKey, n: number, on: boolean) => {
    const points = k.mark_scheme.map((_, j) => (j === n ? on : draft[item.id].points[j] ?? false))
    put(item.id, { points, awarded: Math.min(item.marks, k.mark_scheme.reduce((s, p, j) => s + (points[j] ? p.marks : 0), 0)) })
  }
  const store = () => run(supabase.from('attempt_marks').upsert(items.map((i) => ({ attempt_id: attempt.id, ...draft[i.id] }))))
  const back = () => act(async () => { await store(); await run(supabase.rpc('return_attempt', { p_attempt: attempt.id, p_feedback: feedback })); say(attempt.assignment_id ? 'Returned to the student' : 'Marks saved'); setEditing(false); await reload() })
  const own = !attempt.assignment_id
  return (
    <div className="page wide">
      <Head title={exam.title} actions={marker && returned && !editing ? <button className="btn" onClick={() => setEditing(true)}>Change marks</button> : undefined}>{own || !marker ? 'Your work' : student?.display_name || student?.email || 'Former student'}{attempt.late ? ', handed in late' : ''}</Head>
      <div className="row sticky between">
        <p style={{ fontSize: '1.35rem', fontWeight: 750 }} className="num">{total} of {plural(attempt.max_marks, 'mark')}, {Math.round(percent)}%{grade && `, grade ${grade}`}</p>
        {editing && <div className="row">{!own && !returned && <button className="btn" disabled={busy} onClick={() => act(async () => { await store(); say('Saved. The student cannot see it yet.') })}>Save for later</button>}<button className="btn primary" disabled={busy} onClick={back}>{own ? 'Save marks' : returned ? 'Save and return again' : 'Return to student'}</button></div>}
      </div>
      {returned && attempt.feedback && !editing && <p className="notice" style={{ whiteSpace: 'pre-line' }}>{attempt.feedback}</p>}
      {items.map((i) => {
        const k = keys.find((x) => x.item_id === i.id); const m = draft[i.id]; const a = attempt.answers[i.id]
        return (
          <div className="halves" key={i.id}>
            <article className="paper"><PaperQuestion no={i.position} marks={i.marks} awarded={m.awarded}>
              <Rich text={i.stem} />
              {i.type === 'mcq' ? <Options options={i.options ?? []} chosen={a?.value || undefined} right={String(k?.answer.value ?? '')} locked />
                : <div className="stack tight"><h3 style={{ fontFamily: 'var(--ui)' }}>Answer</h3>{a?.value?.trim() ? <p className="ruled" style={{ minHeight: 0, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{a.value}</p> : !a?.files?.length && <p className="muted">No answer</p>}{a?.files?.map((f, n) => <AnswerFile key={f} path={f} n={n + 1} />)}</div>}
            </PaperQuestion></article>
            <section className="panel stack">
              <h3>Mark scheme</h3>
              {k && (editing && k.mark_scheme.length > 0 ? <>
                {showAnswer(i.type, k.answer) && <div style={{ fontFamily: 'var(--paper)', fontSize: '1.05rem' }}><Rich text={showAnswer(i.type, k.answer)} /></div>}
                <div className="scheme">{k.mark_scheme.map((p, n) => <label key={n}><input type="checkbox" style={{ marginTop: '0.3rem' }} checked={m.points[n] ?? false} onChange={(e) => tick(i, k, n, e.target.checked)} /><Rich text={p.text} /><b className="num">[{p.marks}]</b></label>)}</div>
              </> : i.type === 'mcq' ? <p>{letters.includes(String(k.answer.value)) ? `The answer is ${k.answer.value}.` : ''}</p> : <Scheme type={i.type} answer={k.answer} points={k.mark_scheme} />)}
              {k && k.steps.length > 0 && <details><summary style={{ cursor: 'pointer' }}>Steps</summary><div style={{ paddingTop: '0.75rem' }}><Steps steps={k.steps} /></div></details>}
              {editing ? <div className="row" style={{ alignItems: 'end' }}>
                <div style={{ width: '6.5rem' }}><Field label={`Marks /${i.marks}`}><input type="number" min={0} max={i.marks} step={1} value={m.awarded} onChange={(e) => put(i.id, { awarded: Math.min(i.marks, Math.max(0, Math.round(Number(e.target.value)) || 0)) })} /></Field></div>
                <div className="grow"><Field label="Comment"><input maxLength={1000} value={m.comment} onChange={(e) => put(i.id, { comment: e.target.value })} /></Field></div>
                {aiMarker && i.type === 'written' && k && <button className="btn" disabled={busy} onClick={() => act(async () => { const s = await aiMarker!.suggest({ stem: i.stem, scheme: k.mark_scheme, marks: i.marks, answer: a ?? {} }); put(i.id, { points: s.points, comment: s.comment, source: 'ai', awarded: Math.min(i.marks, k.mark_scheme.reduce((n, p, j) => n + (s.points[j] ? p.marks : 0), 0)) }) })}><Sparkles size={18} aria-hidden />Suggest marks</button>}
              </div> : m.comment && <p className="notice">{m.comment}</p>}
            </section>
          </div>
        )
      })}
      {editing && <Field label={own ? 'Notes to yourself' : 'Feedback for the student'}><textarea maxLength={4000} value={feedback} onChange={(e) => setFeedback(e.target.value)} /></Field>}
    </div>
  )
}
function AnswerFile({ path, n }: { path: string; n: number }) {
  const [url, setUrl] = useState('')
  useEffect(() => { let live = true; void supabase.storage.from('answers').createSignedUrl(path, 3600).then(({ data }) => { if (live) setUrl(data?.signedUrl ?? 'missing') }); return () => { live = false } }, [path])
  if (!url) return <p className="muted">Loading file {n}…</p>
  if (url === 'missing') return <p className="muted">File {n} could not be opened.</p>
  return path.endsWith('.pdf') ? <a className="btn" href={url} target="_blank" rel="noreferrer">Open PDF {n}</a> : <a href={url} target="_blank" rel="noreferrer"><img src={url} alt={`Photo ${n} of the answer`} style={{ border: '1px solid var(--line)' }} /></a>
}
