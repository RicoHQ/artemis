import { NotebookPen } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { useLoad } from '../lib/data'
import { run, supabase } from '../lib/supabase'
import type { Attempt, Exam } from '../lib/types'
import { when } from '../lib/util'
import { Empty, Head, Loaded } from '../ui/bits'
import { PaperTabs } from './Papers'

export default function Exams() {
  const uid = useAuth().session!.user.id
  const state = useLoad(async () => {
    const [exams, attempts] = await Promise.all([
      run(supabase.from('exams').select('*').eq('owner_id', uid).order('created_at', { ascending: false })) as Promise<Exam[]>,
      run(supabase.from('attempts').select('*').eq('user_id', uid).is('assignment_id', null).order('started_at', { ascending: false })) as Promise<Attempt[]>,
    ])
    return { exams, attempts }
  }, [uid])
  return (
    <div className="page">
      <Head title="Papers" actions={<Link className="btn primary" to="/exams/new"><NotebookPen size={19} aria-hidden />Make an exam</Link>}>Build a paper from the question bank, then download it, sit it yourself or set it for a class.</Head>
      <PaperTabs at="mine" />
      <Loaded state={state}>{({ exams, attempts }) => exams.length === 0
        ? <div className="panel"><Empty title="No exams yet"><p>Pick topics and a mark total, and Artemis picks questions that fit.</p><Link className="btn primary" to="/exams/new">Make an exam</Link></Empty></div>
        : <ul className="list">{exams.map((x) => {
          const last = attempts.find((a) => a.exam_id === x.id)
          return <li key={x.id}><Link className="line" to={`/exams/${x.id}`}><span className="grow"><b>{x.title}</b><span className="muted small" style={{ display: 'block' }}>{x.family}, {x.duration_min} minutes, made {when(x.created_at)}</span></span>
            {last && <span className="tag num">{last.status === 'in_progress' ? 'Started' : last.status === 'submitted' ? 'To mark' : `${Number(last.total)}/${last.max_marks}`}</span>}</Link></li>
        })}</ul>}</Loaded>
    </div>
  )
}
