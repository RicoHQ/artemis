import { Copy, Download } from 'lucide-react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { useLoad } from '../lib/data'
import { run, supabase } from '../lib/supabase'
import type { Assignment, Attempt, Exam, Klass, Profile } from '../lib/types'
import { csv, gradeFor, plural, safeName, saveBlob, when } from '../lib/util'
import { Empty, Head, Loaded, useBusy, useTalk } from '../ui/bits'

export default function ClassPage() {
  const { id = '' } = useParams()
  const uid = useAuth().session!.user.id
  const go = useNavigate()
  const [busy, act] = useBusy()
  const { say, ask } = useTalk()
  const state = useLoad(async () => {
    const cls = (await run(supabase.from('classes').select('*').eq('id', id).eq('owner_id', uid).maybeSingle())) as Klass | null
    if (!cls) return null
    const [members, work] = await Promise.all([
      run(supabase.from('class_members').select('user_id').eq('class_id', id)) as Promise<{ user_id: string }[]>,
      run(supabase.from('assignments').select('*').eq('class_id', id).order('created_at')) as Promise<Assignment[]>,
    ])
    const [people, exams, attempts] = await Promise.all([
      run(supabase.from('profiles').select('id,email,display_name,wants_teacher').in('id', members.map((m) => m.user_id))) as Promise<Profile[]>,
      run(supabase.from('exams').select('*').in('id', work.map((w) => w.exam_id))) as Promise<Exam[]>,
      run(supabase.from('attempts').select('*').in('assignment_id', work.map((w) => w.id))) as Promise<Attempt[]>,
    ])
    people.sort((a, b) => (a.display_name || a.email).localeCompare(b.display_name || b.email))
    return { cls, people, work, exams, attempts }
  }, [id, uid])
  return (
    <Loaded state={state}>{(d) => {
      if (!d) return <Empty title="Class not found"><Link className="btn" to="/classes">See your classes</Link></Empty>
      const { cls, people, work, exams, attempts } = d
      const exam = (w: Assignment) => exams.find((e) => e.id === w.exam_id)
      const find = (p: Profile, w: Assignment) => attempts.find((a) => a.user_id === p.id && a.assignment_id === w.id)
      const percent = (a: Attempt) => (Number(a.total) / Math.max(1, a.max_marks)) * 100
      const toMark = attempts.filter((a) => a.status === 'submitted')
      const save = () => saveBlob(new Blob([csv([['Student', 'Email', ...work.map((w) => exam(w)?.title ?? '')], ...people.map((p) => [p.display_name, p.email, ...work.map((w) => { const a = find(p, w); return a?.status === 'returned' ? Number(a.total) : a ? a.status.replace('_', ' ') : '' })])])], { type: 'text/csv' }), `${safeName(cls.name)} marks.csv`)
      return (
        <div className="page wide">
          <Head title={cls.name} actions={<><button className="btn" onClick={() => navigator.clipboard.writeText(cls.join_code).then(() => say('Code copied'), () => say(`The code is ${cls.join_code}`))}><Copy size={18} aria-hidden />Join code {cls.join_code}</button>{people.length > 0 && work.length > 0 && <button className="btn" onClick={save}><Download size={18} aria-hidden />Download marks</button>}</>}>{plural(people.length, 'student')}</Head>
          {toMark.length > 0 && <section className="stack"><h2>To mark</h2><ul className="list">{toMark.map((a) => { const p = people.find((x) => x.id === a.user_id); const w = work.find((x) => x.id === a.assignment_id)!; return <li key={a.id}><Link className="line" to={`/mark/${a.id}`}><span className="grow"><b>{p?.display_name || p?.email || 'Former student'}</b><span className="muted small" style={{ display: 'block' }}>{exam(w)?.title}, handed in {when(a.submitted_at)}</span></span>{a.late && <span className="tag bad">Late</span>}<span className="tag">Mark</span></Link></li> })}</ul></section>}
          <section className="stack"><h2>Marks</h2>
            {people.length === 0 ? <div className="panel"><Empty title="No students yet"><p>Give your students the code <b>{cls.join_code}</b>. They enter it on the Classes page.</p></Empty></div>
              : work.length === 0 ? <div className="panel"><Empty title="No exams set"><p>Open one of your exams and choose Set for a class.</p><Link className="btn primary" to="/exams">Go to exams</Link></Empty></div>
                : <div className="list scroll"><table><thead><tr><th scope="col">Student</th>{work.map((w) => <th key={w.id} scope="col">{exam(w)?.title}<div className="small" style={{ fontWeight: 400 }}>{w.due_at ? `Due ${when(w.due_at)}` : 'No due date'}</div></th>)}<th><span className="sr">Actions</span></th></tr></thead>
                  <tbody>{people.map((p) => <tr key={p.id}><th scope="row" style={{ color: 'var(--ink)' }}>{p.display_name || p.email}</th>{work.map((w) => { const a = find(p, w); return <td key={w.id} className="num">{!a ? <span className="muted">Not started</span> : a.status === 'in_progress' ? <span className="muted">Started</span> : <Link to={`/mark/${a.id}`}>{a.status === 'returned' ? `${Number(a.total)}/${a.max_marks}, ${Math.round(percent(a))}% ${gradeFor(percent(a), exam(w)?.boundaries ?? [])}` : 'Mark now'}</Link>}</td> })}
                    <td><button className="btn quiet" disabled={busy} onClick={async () => { if (await ask({ title: `Remove ${p.display_name || p.email}?`, text: 'Their past work is kept, but they lose access to this class.', action: 'Remove' })) void act(async () => { await run(supabase.from('class_members').delete().eq('class_id', cls.id).eq('user_id', p.id)); await state.reload() }) }}>Remove</button></td></tr>)}</tbody></table></div>}
          </section>
          {work.length > 0 && <section className="stack"><h2>Set exams</h2><ul className="list">{work.map((w) => <li key={w.id} className="line"><span className="grow"><b>{exam(w)?.title}</b><span className="muted small" style={{ display: 'block' }}>{w.timed ? `${exam(w)?.duration_min} minutes` : 'Untimed'}</span></span><button className="btn quiet danger" disabled={busy} onClick={async () => { if (await ask({ title: 'Take back this exam?', text: 'Every answer and mark for it in this class is deleted.', action: 'Take back' })) void act(async () => { await run(supabase.from('assignments').delete().eq('id', w.id)); await state.reload() }) }}>Take back</button></li>)}</ul></section>}
          <div><button className="btn quiet danger" disabled={busy} onClick={async () => { if (await ask({ title: `Delete ${cls.name}?`, text: 'This deletes the class and all of its work and marks.', action: 'Delete class' })) void act(async () => { await run(supabase.from('classes').delete().eq('id', cls.id)); go('/classes', { replace: true }) }) }}>Delete class</button></div>
        </div>
      )
    }}</Loaded>
  )
}
