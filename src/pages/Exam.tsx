import { Download, PenLine, Printer, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { useLoad } from '../lib/data'
import { downloadPdf } from '../lib/download'
import { run, supabase } from '../lib/supabase'
import type { Exam, ExamItem, ExamKey, Klass } from '../lib/types'
import { plural } from '../lib/util'
import { Empty, Field, Head, Loaded, Modal, Segments, useBusy, useTalk } from '../ui/bits'
import { PaperView, views, type View } from '../ui/PaperView'

export default function ExamPage() {
  const { id = '' } = useParams()
  const { session, isTeacher } = useAuth()
  const uid = session!.user.id
  const go = useNavigate()
  const [view, setView] = useState<View>('paper')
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
      const full = items.map((i) => { const k = keys.find((x) => x.item_id === i.id); return { type: i.type, marks: i.marks, stem: i.stem, options: i.options, answer: k?.answer ?? {}, mark_scheme: k?.mark_scheme ?? [], steps: k?.steps ?? [] } })
      const pdf = (mode: View) => act(() => downloadPdf({ title: exam.title, subtitle: exam.family, duration_min: exam.duration_min, total_marks: total, instructions: exam.instructions, items: full }, mode))
      return (
        <div className="page">
          <div className="no-print stack">
            <Head title={exam.title}>{exam.family}, {plural(total, 'mark')}, {exam.duration_min} minutes</Head>
            <div className="row actions">
              <button className="btn primary" onClick={() => go(`/sit/${exam.id}`)}>Sit this exam</button>
              {isTeacher && <button className="btn" onClick={() => setSetting(true)}>Set for a class</button>}
              <button className="btn" disabled={busy} onClick={() => pdf('paper')}><Download size={18} aria-hidden />Question paper PDF</button>
              <button className="btn" disabled={busy} onClick={() => pdf('scheme')}><Download size={18} aria-hidden />Mark scheme PDF</button>
              <button className="btn quiet" onClick={() => window.print()}><Printer size={18} aria-hidden />Print</button>
              <Link className="btn" to={`/exams/${exam.id}/edit`}><PenLine size={18} aria-hidden />Edit</Link>
              <button className="btn quiet danger" disabled={busy} onClick={async () => { if (await ask({ title: 'Delete this exam?', text: 'Any class work and marks for it are deleted too.', action: 'Delete' })) void act(async () => { await run(supabase.from('exams').delete().eq('id', exam.id)); say('Deleted'); go('/exams', { replace: true }) }) }}><Trash2 size={18} aria-hidden />Delete</button>
            </div>
            <Segments label="Show" value={view} onChange={setView} options={views} />
          </div>
          <div className="print-only"><h1>{exam.title}</h1><p>{view === 'scheme' ? 'Mark scheme. ' : ''}{exam.family}. {plural(total, 'mark')}. {exam.duration_min} minutes.</p>{view === 'paper' && <><p style={{ margin: '1rem 0' }}>Name ______________________________ &nbsp; Class ______________ &nbsp; Date ______________</p><p style={{ whiteSpace: 'pre-line' }}>{exam.instructions}</p></>}</div>
          <PaperView view={view} items={full} />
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
