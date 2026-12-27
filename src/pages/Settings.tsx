import { useState } from 'react'
import { useAuth } from '../lib/auth'
import { clearCache, getCounts, getSubjects, useLoad } from '../lib/data'
import { loadPack } from '../lib/pack'
import { run, supabase } from '../lib/supabase'
import type { Profile } from '../lib/types'
import { plural } from '../lib/util'
import { Field, Head, Loaded, Segments, useBusy, useTalk } from '../ui/bits'

type Theme = 'system' | 'light' | 'dark'
export default function Settings() {
  const { profile, session, refresh, isTeacher, isAdmin } = useAuth()
  const uid = session!.user.id
  const [theme, setTheme] = useState<Theme>(() => (document.documentElement.dataset.theme as Theme) ?? 'system')
  const [name, setName] = useState(profile?.display_name ?? '')
  const [busy, act] = useBusy()
  const { say, ask } = useTalk()
  const pick = (t: Theme) => {
    setTheme(t)
    if (t === 'system') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t
    try { if (t === 'system') localStorage.removeItem('artemis-theme'); else localStorage.setItem('artemis-theme', t) } catch { /* optional */ }
  }
  const erase = async () => {
    if (!(await ask({ title: 'Delete your account?', text: 'Your files, exams, classes, marks and progress are deleted for good.', action: 'Delete account' }))) return
    void act(async () => {
      const docs = (await run(supabase.from('documents').select('path'))) as { path: string }[]
      for (let i = 0; i < docs.length; i += 100) await run(supabase.storage.from('library').remove(docs.slice(i, i + 100).map((d) => d.path)) as never)
      await run(supabase.rpc('delete_my_account'))
      await supabase.auth.signOut({ scope: 'local' })
    })
  }
  return (
    <div className="page">
      <Head title="Settings" />
      <section className="stack"><h2>Appearance</h2><div><Segments label="Theme" value={theme} onChange={pick} options={[['system', 'Match device'], ['light', 'Light'], ['dark', 'Dark']]} /></div></section>
      <section className="stack" style={{ maxWidth: '30rem' }}><h2>Account</h2>
        <form className="stack" onSubmit={(e) => { e.preventDefault(); void act(async () => { await run(supabase.from('profiles').update({ display_name: name.trim() }).eq('id', uid)); await refresh(); say('Name saved') }) }}>
          <Field label="Name" hint="Your teachers see this."><input required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <p className="muted">{profile?.email}, {isAdmin ? 'site owner' : isTeacher ? 'teacher' : 'student'}</p>
          <div className="row"><button className="btn primary" disabled={busy}>Save name</button><button type="button" className="btn" onClick={() => supabase.auth.signOut({ scope: 'local' })}>Sign out</button></div>
        </form>
      </section>
      {isAdmin && <Admin />}
      <section className="stack"><h2>Delete account</h2><p className="muted">This removes everything you have stored here.</p><div><button className="btn danger" disabled={busy} onClick={erase}>Delete my account</button></div></section>
    </div>
  )
}
function Admin() {
  const [progress, setProgress] = useState('')
  const [busy, act] = useBusy()
  const { say } = useTalk()
  const state = useLoad(async () => {
    const [asking, roles, people, counts, subjects] = await Promise.all([
      run(supabase.from('profiles').select('id,email,display_name,wants_teacher').eq('wants_teacher', true).order('created_at')) as Promise<Profile[]>,
      run(supabase.from('user_roles').select('user_id').eq('role', 'teacher')) as Promise<{ user_id: string }[]>,
      run(supabase.from('profiles').select('id,email,display_name,wants_teacher').order('created_at').limit(1000)) as Promise<Profile[]>,
      getCounts(), getSubjects(),
    ])
    const teachers = new Set(roles.map((r) => r.user_id))
    return { asking: asking.filter((p) => !teachers.has(p.id)), teachers: people.filter((p) => teachers.has(p.id)), people: people.length, questions: Object.entries(counts).reduce((a, [k, n]) => a + (k.includes(':') ? 0 : n), 0), subjects: subjects.length }
  }, [])
  const set = (p: Profile, on: boolean) => act(async () => { await run(supabase.rpc('set_teacher', { p_user: p.id, p_on: on })); say(on ? `${p.display_name || p.email} is now a teacher` : 'Updated'); await state.reload() })
  return (
    <section className="stack"><h2>Site owner</h2>
      <Loaded state={state}>{(d) => <>
        <div className="panel stack">
          <h3>Question bank</h3>
          <p>{d.subjects ? `${plural(d.subjects, 'subject')} and ${plural(d.questions, 'question')} loaded.` : 'Nothing is loaded yet. Load it once to fill the subject list and question bank.'}</p>
          <div className="row"><button className={`btn ${d.subjects ? '' : 'primary'}`} disabled={busy} onClick={() => act(async () => { try { const n = await loadPack(setProgress); clearCache(); say(`${plural(n, 'question')} loaded`); await state.reload() } finally { setProgress('') } })}>{d.subjects ? 'Load the latest version' : 'Load the question bank'}</button>{progress && <span role="status">{progress}</span>}</div>
        </div>
        <div className="panel stack">
          <h3>Teacher requests</h3>
          {d.asking.length === 0 ? <p className="muted">No one is waiting. {plural(d.people, 'person has', 'people have')} an account.</p> : <ul>{d.asking.map((p) => <li key={p.id} className="row between" style={{ padding: '0.4rem 0' }}><span className="grow" style={{ overflowWrap: 'anywhere' }}><b>{p.display_name}</b> {p.email}</span><span className="row"><button className="btn primary" disabled={busy} onClick={() => set(p, true)}>Approve</button><button className="btn" disabled={busy} onClick={() => set(p, false)}>Decline</button></span></li>)}</ul>}
          {d.teachers.length > 0 && <details><summary style={{ cursor: 'pointer' }}>{plural(d.teachers.length, 'teacher')}</summary><ul>{d.teachers.map((p) => <li key={p.id} className="row between" style={{ padding: '0.4rem 0' }}><span className="grow" style={{ overflowWrap: 'anywhere' }}><b>{p.display_name}</b> {p.email}</span><button className="btn quiet" disabled={busy} onClick={() => set(p, false)}>Remove teacher access</button></li>)}</ul></details>}
        </div>
      </>}</Loaded>
    </section>
  )
}
