import { PenLine, Printer, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { useLoad } from '../lib/data'
import { run, supabase } from '../lib/supabase'
import type { Exam, ExamItem, ExamKey, Klass } from '../lib/types'
import { plural } from '../lib/util'
import { Empty, Field, Head, Loaded, Modal, Rich, Segments, useBusy, useTalk } from '../ui/bits'
import { Options, PaperQuestion, Scheme, Steps } from '../ui/Question'

export default function ExamPage() {
  const { id = '' } = useParams()
  const { session, isTeacher } = useAuth()
  const uid = session!.user.id
  const go = useNavigate()
  const [view, setView] = useState<'paper' | 'scheme'>('paper')
  const [setting, setSetting] = useState(false)
  const [busy, act] = useBusy()
  const { say, ask } = useTalk()
  const state = useLoad(async () => {
    const exam = (await run(supabase.from('exams').select('*').eq('id', id).eq('owner_id', uid).maybeSingle())) as Exam | null
    if (!exam) return null
    const items = (await run(supabase.from('exam_items').select('*').eq('exam_id', id).order('position'))) as ExamItem[]
    const keys = (await run(supabase.from('exam_keys').select('*').in('item_id', items.map((i) => i.id)))) as ExamKey[]
    const classes = isTeacher ? (await run(supabase.from('classes').select('*').eq('owner_id', uid).order('name'))) as Klass[] : []
    return { exam, items, keys, classes }
  }, [id, uid, isTeacher])
  return (
    <Loaded state={state}>{(d) => {
      if (!d) return <Empty title="Exam not found"><Link className="btn" to="/exams">See your exams</Link></Empty>
      const { exam, items, keys, classes } = d
      const total = items.reduce((n, i) => n + i.marks, 0)
      return (
        <div className="page">
          <div className="no-print stack">
            <Head title={exam.title}>{exam.family}, {plural(total, 'mark')}, {exam.duration_min} minutes</Head>
            <div className="row">
              <button className="btn primary" onClick={() => go(`/sit/${exam.id}`)}>Sit this exam</button>
              {isTeacher && <button className="btn" onClick={() => setSetting(true)}>Set for a class</button>}
              <button className="btn" onClick={() => window.print()}><Printer size={18} aria-hidden />Print or save as PDF</button>
              <Link className="btn" to={`/exams/${exam.id}/edit`}><PenLine size={18} aria-hidden />Edit</Link>
              <button className="btn quiet danger" disabled={busy} onClick={async () => { if (await ask({ title: 'Delete this exam?', text: 'Any class work and marks for it are deleted too.', action: 'Delete' })) void act(async () => { await run(supabase.from('exams').delete().eq('id', exam.id)); say('Deleted'); go('/exams', { replace: true }) }) }}><Trash2 size={18} aria-hidden />Delete</button>
            </div>
            <Segments label="Show" value={view} onChange={setView} options={[['paper', 'Question paper'], ['scheme', 'Mark scheme']]} />
          </div>
          <div className="print-only"><h1>{exam.title}</h1><p>{view === 'scheme' ? 'Mark scheme. ' : ''}{exam.family}. {plural(total, 'mark')}. {exam.duration_min} minutes.</p>{view === 'paper' && <><p style={{ margin: '1rem 0' }}>Name ______________________________ &nbsp; Class ______________ &nbsp; Date ______________</p><p style={{ whiteSpace: 'pre-line' }}>{exam.instructions}</p></>}</div>
          <div className="paper">{items.map((i) => {
            const k = keys.find((x) => x.item_id === i.id)
            return <PaperQuestion key={i.id} no={i.position} marks={i.marks}>
              {view === 'paper' ? <><Rich text={i.stem} />{i.type === 'mcq' ? <Options options={i.options ?? []} /> : <div className="lines" aria-hidden>{Array.from({ length: i.type === 'numeric' ? Math.min(6, i.marks + 2) : Math.min(24, i.marks * 2) }, (_, n) => <i key={n} />)}</div>}</>
                : k && <div style={{ fontFamily: 'var(--ui)' }} className="stack"><Scheme type={i.type} answer={k.answer} points={k.mark_scheme} />{k.steps.length > 0 && <details className="no-print"><summary style={{ cursor: 'pointer' }}>Steps</summary><div style={{ paddingTop: '0.75rem' }}><Steps steps={k.steps} /></div></details>}</div>}
            </PaperQuestion>
          })}</div>
          <Modal open={setting} onClose={() => setSetting(false)} title="Set for a class">{classes.length === 0 ? <Empty title="You have no classes yet"><Link className="btn" to="/classes">Make a class</Link></Empty> : <Assign exam={exam} classes={classes} done={(c) => { setSetting(false); say('Exam set'); go(`/classes/${c}`) }} />}</Modal>
        </div>
      )
    }}</Loaded>
  )
}
function Assign({ exam, classes, done }: { exam: Exam; classes: Klass[]; done: (id: string) => void }) {
  const [cls, setCls] = useState(classes[0].id)
  const [due, setDue] = useState('')
  const [timed, setTimed] = useState(true)
  const [busy, act] = useBusy()
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); void act(async () => { await run(supabase.from('assignments').insert({ class_id: cls, exam_id: exam.id, due_at: due ? new Date(due).toISOString() : null, timed })); done(cls) }) }}>
      <Field label="Class"><select value={cls} onChange={(e) => setCls(e.target.value)}>{classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
      <Field label="Due" hint="Leave empty for no due date."><input type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} /></Field>
      <label className="check"><input type="checkbox" checked={timed} onChange={(e) => setTimed(e.target.checked)} /><span>Give students {exam.duration_min} minutes from when they start</span></label>
      <p className="muted small">Students can find public bank questions in practice. For a test that counts, use changed versions or your own questions.</p>
      <div className="row" style={{ justifyContent: 'flex-end' }}><button className="btn primary" disabled={busy}>Set exam</button></div>
    </form>
  )
}
