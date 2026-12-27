import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { useLoad } from '../lib/data'
import { run, supabase } from '../lib/supabase'
import type { Klass } from '../lib/types'
import { Empty, Field, Head, Loaded, useBusy, useTalk } from '../ui/bits'
import { DueList, getDue } from './Home'

export default function Classes() {
  const { session, isTeacher, profile, refresh } = useAuth()
  const uid = session!.user.id
  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [busy, act] = useBusy()
  const { say } = useTalk()
  const state = useLoad(async () => {
    const [classes, due] = await Promise.all([run(supabase.from('classes').select('*').order('name')) as Promise<Klass[]>, getDue(uid)])
    return { taught: classes.filter((c) => c.owner_id === uid), joined: classes.filter((c) => c.owner_id !== uid), due }
  }, [uid])
  const join = () => act(async () => { await run(supabase.rpc('join_class', { p_code: code })); setCode(''); say('You joined the class'); await state.reload() })
  const make = () => act(async () => { await run(supabase.from('classes').insert({ name: name.trim() })); setName(''); say('Class made'); await state.reload() })
  return (
    <div className="page">
      <Head title="Classes" />
      <Loaded state={state}>{({ taught, joined, due }) => (
        <div className="split">
          <div className="stack" style={{ gap: '1.75rem' }}>
            {isTeacher && <section className="stack"><h2>Classes you teach</h2>{taught.length === 0 ? <div className="panel"><Empty title="No classes yet"><p>Make a class, then give students its join code.</p></Empty></div> : <ul className="list">{taught.map((c) => <li key={c.id}><Link className="line" to={`/classes/${c.id}`}><b className="grow">{c.name}</b><span className="tag num">{c.join_code}</span></Link></li>)}</ul>}</section>}
            <section className="stack"><h2>Your work</h2>{due.length ? <DueList due={due} /> : <div className="panel"><Empty title="Nothing set yet"><p>Exams your teacher sets will show up here.</p></Empty></div>}</section>
            {joined.length > 0 && <section className="stack"><h2>Classes you're in</h2><ul className="list">{joined.map((c) => <li key={c.id} className="line"><b className="grow">{c.name}</b><button className="btn quiet" disabled={busy} onClick={() => act(async () => { await run(supabase.from('class_members').delete().eq('class_id', c.id).eq('user_id', uid)); await state.reload() })}>Leave</button></li>)}</ul></section>}
          </div>
          <aside className="stack">
            {isTeacher && <form className="panel stack" onSubmit={(e) => { e.preventDefault(); void make() }}><Field label="New class"><input required maxLength={120} placeholder="Year 10 Physics" value={name} onChange={(e) => setName(e.target.value)} /></Field><button className="btn primary" disabled={busy}>Make class</button></form>}
            <form className="panel stack" onSubmit={(e) => { e.preventDefault(); void join() }}><Field label="Join a class" hint="Your teacher has the code."><input required maxLength={12} autoCapitalize="characters" autoComplete="off" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} /></Field><button className={`btn ${isTeacher ? '' : 'primary'}`} disabled={busy}>Join class</button></form>
            {!isTeacher && <div className="panel stack"><h3>Teaching a class?</h3>{profile?.wants_teacher ? <p className="muted">Your request is with the site owner.</p> : <><p className="muted">Teacher accounts can make classes, set exams and mark work.</p><button className="btn" disabled={busy} onClick={() => act(async () => { await run(supabase.from('profiles').update({ wants_teacher: true }).eq('id', uid)); await refresh(); say('Request sent') })}>Ask for a teacher account</button></>}</div>}
          </aside>
        </div>
      )}</Loaded>
    </div>
  )
}
