import { Camera, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { useLoad } from '../lib/data'
import { run, supabase } from '../lib/supabase'
import type { Assignment, Attempt, Exam, ExamItem, GivenAnswer } from '../lib/types'
import { plural } from '../lib/util'
import { Empty, Head, Loaded, Rich, useBusy, useTalk } from '../ui/bits'
import { AnswerBox, PaperQuestion } from '../ui/Question'

export default function Sit() {
  const { id = '' } = useParams()
  const [params] = useSearchParams()
  const assignment = params.get('assignment')
  const [begun, setBegun] = useState(false)
  const uid = useAuth().session!.user.id
  const intro = useLoad(async () => {
    const exam = (await run(supabase.from('exams').select('*').eq('id', id).maybeSingle())) as Exam | null
    const a = assignment ? ((await run(supabase.from('assignments').select('*').eq('id', assignment).maybeSingle())) as Assignment | null) : null
    let q = supabase.from('attempts').select('*').eq('exam_id', id).eq('user_id', uid)
    q = assignment ? q.eq('assignment_id', assignment) : q.is('assignment_id', null).eq('status', 'in_progress')
    const old = ((await run(q.limit(1))) as Attempt[])[0]
    return { exam, a, old }
  }, [id, assignment, uid])
  return (
    <Loaded state={intro}>{({ exam, a, old }) => {
      if (!exam || (assignment && !a)) return <Empty title="This exam is not open for you"><Link className="btn" to="/">Go home</Link></Empty>
      if (begun || old?.status === 'in_progress') return <Paper exam={exam} assignment={a} />
      if (old) return <Empty title="You already handed this in"><Link className="btn" to={`/mark/${old.id}`}>See your work</Link></Empty>
      const timed = !a || a.timed
      return <div className="page"><Head title={exam.title}>{exam.family}, {timed ? `${exam.duration_min} minutes` : 'no time limit'}</Head><div className="panel stack"><p style={{ whiteSpace: 'pre-line' }}>{exam.instructions}</p><p className="muted">{timed ? 'The clock starts when you press Start and keeps running if you leave. ' : ''}Your answers save as you go.</p><div><button className="btn primary" onClick={() => setBegun(true)}>Start</button></div></div></div>
    }}</Loaded>
  )
}

function Paper({ exam, assignment }: { exam: Exam; assignment: Assignment | null }) {
  const go = useNavigate()
  const uid = useAuth().session!.user.id
  const state = useLoad(async () => {
    const attemptId = (await run(supabase.rpc('start_attempt', { p_exam: exam.id, p_assignment: assignment?.id ?? null }))) as string
    const [attempt, items] = await Promise.all([run(supabase.from('attempts').select('*').eq('id', attemptId).single()) as Promise<Attempt>, run(supabase.from('exam_items').select('*').eq('exam_id', exam.id).order('position')) as Promise<ExamItem[]>])
    // Answers typed while offline are kept on this device until they reach the server.
    let answers = attempt.answers
    try { const local = JSON.parse(localStorage.getItem(`artemis-${attemptId}`) ?? 'null'); if (local) answers = { ...answers, ...local } } catch { /* storage is optional */ }
    return { attempt, items, answers }
  }, [exam.id, assignment?.id])
  return <Loaded state={state}>{({ attempt, items, answers }) => <Answering {...{ exam, assignment, attempt, items, uid }} start={answers} done={() => go(`/mark/${attempt.id}`, { replace: true })} />}</Loaded>
}

function Answering({ exam, assignment, attempt, items, start, uid, done }: { exam: Exam; assignment: Assignment | null; attempt: Attempt; items: ExamItem[]; start: Record<string, GivenAnswer>; uid: string; done: () => void }) {
  const [answers, setAnswers] = useState(start)
  const [state, setState] = useState<'saved' | 'saving' | 'offline'>('saved')
  const [now, setNow] = useState(Date.now())
  const latest = useRef(start); const timer = useRef(0); const over = useRef(false)
  const [busy, act] = useBusy()
  const { say, ask } = useTalk()
  const key = `artemis-${attempt.id}`
  const timed = !assignment || assignment.timed
  const end = timed ? new Date(attempt.started_at).getTime() + exam.duration_min * 60_000 : null
  const left = end === null ? null : Math.max(0, Math.floor((end - now) / 1000))

  const push = useCallback(async () => {
    const sending = latest.current
    setState('saving')
    const { error } = await supabase.from('attempts').update({ answers: sending }).eq('id', attempt.id)
    if (error) { setState('offline'); clearTimeout(timer.current); timer.current = window.setTimeout(() => void push(), 5000); return false }
    if (sending === latest.current) { setState('saved'); try { localStorage.removeItem(key) } catch { /* optional */ } }
    return true
  }, [attempt.id, key])
  const put = (item: string, v: GivenAnswer) => {
    const next = { ...latest.current, [item]: { ...latest.current[item], ...v } }
    latest.current = next; setAnswers(next); setState('saving')
    try { localStorage.setItem(key, JSON.stringify(next)) } catch { /* optional */ }
    clearTimeout(timer.current); timer.current = window.setTimeout(() => void push(), 900)
  }
  const hand = useCallback(() => act(async () => {
    clearTimeout(timer.current)
    if (!(await push())) throw new Error('Your answers could not be sent. They are safe on this device. Check your connection and try again.')
    await run(supabase.rpc('submit_attempt', { p_attempt: attempt.id }))
    done()
  }), [act, push, attempt.id, done])
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => { clearInterval(t); clearTimeout(timer.current) } }, [])
  useEffect(() => { if (left === 0 && !over.current) { over.current = true; say('Time is up. Handing in your answers.'); void hand() } }, [left, hand, say])

  const addFiles = (item: string, files: File[]) => act(async () => {
    for (const f of files) {
      if (!/^image\/(jpeg|png|webp)$|^application\/pdf$/.test(f.type)) throw new Error('Use a JPG, PNG, WebP or PDF file.')
      if (f.size > 10 * 1024 * 1024) throw new Error('Each file can be up to 10 MB.')
      const path = `${uid}/${attempt.id}/${crypto.randomUUID()}.${f.type === 'application/pdf' ? 'pdf' : f.type.split('/')[1]}`
      await run(supabase.storage.from('answers').upload(path, f, { contentType: f.type }) as never)
      put(item, { files: [...(latest.current[item]?.files ?? []), path] })
    }
  })
  const answered = items.filter((i) => answers[i.id]?.value?.trim() || answers[i.id]?.files?.length).length
  const clock = left === null ? '' : `${Math.floor(left / 3600) ? `${Math.floor(left / 3600)}:` : ''}${String(Math.floor((left % 3600) / 60)).padStart(2, '0')}:${String(left % 60).padStart(2, '0')}`
  return (
    <div className="page">
      <div className="sticky row between">
        <h1 style={{ fontSize: '1.2rem' }} className="grow">{exam.title}</h1>
        <span className="muted small" role="status">{state === 'saved' ? 'Saved' : state === 'saving' ? 'Saving…' : 'Offline. Kept on this device'}</span>
        {left !== null && <span className={`timer ${left < 300 ? 'low' : ''}`} role="timer" aria-label="Time left">{clock}</span>}
      </div>
      <p style={{ whiteSpace: 'pre-line' }}>{exam.instructions}</p>
      <div className="paper">{items.map((i) => (
        <PaperQuestion key={i.id} no={i.position} marks={i.marks}>
          <Rich text={i.stem} />
          <AnswerBox type={i.type} options={i.options} value={answers[i.id]?.value ?? ''} onChange={(value) => put(i.id, { value })} />
          {i.type === 'written' && <div className="stack tight" style={{ fontFamily: 'var(--ui)', fontSize: '1rem' }}>
            {(answers[i.id]?.files ?? []).map((f, n) => <div key={f} className="row"><span className="tag">File {n + 1}</span><button className="btn quiet" disabled={busy} onClick={() => act(async () => { await run(supabase.storage.from('answers').remove([f]) as never); put(i.id, { files: latest.current[i.id]?.files?.filter((x) => x !== f) }) })}><X size={18} aria-hidden />Remove</button></div>)}
            <div><label className="btn"><Camera size={18} aria-hidden />Add a photo or scan<input type="file" className="sr" accept="image/jpeg,image/png,image/webp,application/pdf" multiple disabled={busy} onChange={(e) => { const l = [...(e.target.files ?? [])]; e.target.value = ''; if (l.length) void addFiles(i.id, l) }} /></label></div>
          </div>}
        </PaperQuestion>))}
      </div>
      <div className="row between"><span className="muted">{answered} of {plural(items.length, 'question')} answered</span><button className="btn primary" disabled={busy} onClick={async () => { if (await ask({ title: 'Hand in your answers?', text: answered < items.length ? `${plural(items.length - answered, 'question')} still ${items.length - answered === 1 ? 'has' : 'have'} no answer. You can't change anything after this.` : "You can't change anything after this.", action: 'Hand in' })) void hand() }}>{busy ? 'One moment…' : 'Hand in'}</button></div>
    </div>
  )
}
