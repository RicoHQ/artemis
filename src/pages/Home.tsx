import { ArrowUpFromLine, NotebookPen, Target } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { getMastery, getTopics, phase, useLoad } from '../lib/data'
import { run, supabase } from '../lib/supabase'
import type { Assignment, Attempt, Exam } from '../lib/types'
import { plural, when } from '../lib/util'
import { Empty, Head, Loaded, Tally } from '../ui/bits'

export interface Due { assignment: Assignment; exam: Exam; attempt?: Attempt }
export async function getDue(uid: string): Promise<Due[]> {
  const mine = (await run(supabase.from('class_members').select('class_id').eq('user_id', uid))) as { class_id: string }[]
  if (!mine.length) return []
  const assignments = (await run(supabase.from('assignments').select('*').in('class_id', mine.map((m) => m.class_id)).order('due_at', { ascending: true }))) as Assignment[]
  if (!assignments.length) return []
  const [exams, attempts] = await Promise.all([
    run(supabase.from('exams').select('*').in('id', [...new Set(assignments.map((a) => a.exam_id))])) as Promise<Exam[]>,
    run(supabase.from('attempts').select('*').eq('user_id', uid).in('assignment_id', assignments.map((a) => a.id))) as Promise<Attempt[]>,
  ])
  return assignments.flatMap((assignment) => {
    const exam = exams.find((e) => e.id === assignment.exam_id)
    return exam ? [{ assignment, exam, attempt: attempts.find((t) => t.assignment_id === assignment.id) }] : []
  })
}
export function DueList({ due }: { due: Due[] }) {
  return (
    <ul className="list">{due.map(({ assignment: a, exam, attempt }) => (
      <li key={a.id}><Link className="line" to={attempt && attempt.status !== 'in_progress' ? `/mark/${attempt.id}` : `/sit/${exam.id}?assignment=${a.id}`}>
        <div className="grow"><b>{exam.title}</b><div className="muted small">{attempt?.status === 'returned' ? 'Marked' : attempt?.status === 'submitted' ? 'Handed in, waiting for marks' : a.due_at ? `Due ${when(a.due_at)}` : 'No due date'}</div></div>
        {attempt?.status === 'returned' ? <span className="tag good num">{Number(attempt.total)}/{attempt.max_marks}</span>
          : attempt?.status === 'submitted' ? <span className="tag">Handed in</span>
            : a.due_at && new Date(a.due_at) < new Date() ? <span className="tag bad">Late</span> : <span className="tag">{attempt ? 'Carry on' : 'Start'}</span>}
      </Link></li>))}
    </ul>
  )
}

export default function Home() {
  const { profile, session } = useAuth()
  const uid = session!.user.id
  const state = useLoad(async () => {
    const [topics, mastery, due] = await Promise.all([getTopics(), getMastery(), getDue(uid)])
    return { topics, mastery, due: due.filter((d) => d.attempt?.status !== 'returned') }
  }, [uid])
  const first = profile?.display_name.split(' ')[0]
  return (
    <div className="page">
      <Head title={first ? `Hello, ${first}` : 'Hello'} />
      <div className="row actions">
        <Link className="btn primary" to="/practice"><Target size={19} aria-hidden />Start practising</Link>
        <Link className="btn" to="/papers"><NotebookPen size={19} aria-hidden />Practice papers</Link>
        <Link className="btn" to="/library"><ArrowUpFromLine size={19} aria-hidden />Add my own PDFs</Link>
      </div>
      <Loaded state={state}>{({ topics, mastery, due }) => {
        const tried = topics.filter((t) => mastery[t.id]).sort((a, b) => phase(mastery[a.id]) - phase(mastery[b.id]))
        return <>
          {due.length > 0 && <section className="stack"><h2>Set by your teacher</h2><DueList due={due} /></section>}
          <section className="stack">
            <h2>{tried.length ? 'Practise these next' : 'Your topics'}</h2>
            {tried.length === 0
              ? <div className="panel"><Empty title="No practice yet"><p>Answer a few questions and your weakest topics will show up here, with tally marks that fill in as you improve.</p><Link className="btn" to="/subjects">Choose a subject</Link></Empty></div>
              : <div className="topics">{tried.slice(0, 9).map((t) => (
                <Link className="topic" key={t.id} to={`/practice?family=${encodeURIComponent(t.family)}&topic=${t.id}`}>
                  <Tally level={phase(mastery[t.id])} /><span><b>{t.name}</b><span className="muted small">{t.family}, {Math.round((mastery[t.id].won / mastery[t.id].marks) * 100)}% over {plural(mastery[t.id].tries, 'question')}</span></span>
                </Link>))}</div>}
          </section>
        </>
      }}</Loaded>
    </div>
  )
}
