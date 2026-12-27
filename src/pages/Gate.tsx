import { MailCheck } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { useAuth } from '../lib/auth'
import { explain, siteUrl, supabase } from '../lib/supabase'
import { moonTonight } from '../lib/util'
import { Field, Moon } from '../ui/bits'

type Mode = 'in' | 'up' | 'forgot' | 'sent' | 'reset-sent'

export default function Gate() {
  const { session, recovering, endRecovery } = useAuth()
  const params = new URLSearchParams(location.search)
  const [mode, setMode] = useState<Mode>('in')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [name, setName] = useState('')
  const [teacher, setTeacher] = useState(false)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(
    params.get('error_description') ? { text: 'That link has expired or was already used. Sign in, or ask for a new link.', bad: true }
      : params.has('code') && !session ? { text: 'If you just confirmed your email, you can sign in now.' } : null)
  const moon = moonTonight()

  const go = (m: Mode) => { setMode(m); setNote(null) }
  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    setBusy(true); setNote(null)
    try {
      if (recovering) {
        const { error } = await supabase.auth.updateUser({ password })
        if (error) throw error
        endRecovery()
      } else if (mode === 'in') {
        const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
        if (error) throw error
      } else if (mode === 'up') {
        const { data, error } = await supabase.auth.signUp({
          email: email.trim(), password,
          options: { emailRedirectTo: siteUrl(), data: { display_name: name.trim(), wants_teacher: String(teacher) } },
        })
        if (error) throw error
        if (!data.session) go('sent')
      } else {
        const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: siteUrl() })
        if (error) throw error
        go('reset-sent')
      }
    } catch (err) { setNote({ text: explain(err), bad: true }) } finally { setBusy(false) }
  }
  async function resend() {
    setBusy(true)
    const { error } = await supabase.auth.resend({ type: 'signup', email: email.trim() || session?.user.email || '', options: { emailRedirectTo: siteUrl() } })
    setNote(error ? { text: explain(error), bad: true } : { text: 'Sent again. Check your spam folder too.' })
    setBusy(false)
  }

  const waiting = mode === 'sent' || (session && !session.user.email_confirmed_at)
  return (
    <div className="gate">
      <section className="sky" data-theme="dark">
        <div className="big"><SkyMoon lit={moon.lit} waxing={moon.waxing} /></div>
        <div className="brand"><SkyMoon lit={0.5} waxing size={30} /><span>Artemis</span></div>
        <div className="words">
          <h1>Practise until the moon is full</h1>
          <p>Every topic has a moon that fills as you win marks. This one shows the real moon tonight.</p>
          <p className="small">Artemis is independent. It is not endorsed by Cambridge or Pearson.</p>
        </div>
      </section>
      <main className="door">
        {waiting ? (
          <div className="inner">
            <MailCheck size={36} color="var(--primary)" aria-hidden />
            <h2>Check your email</h2>
            <p>We sent a link to <b>{email || session?.user.email}</b>. Open it to confirm your email, then sign in here.</p>
            {note && <p className={`notice ${note.bad ? 'bad' : 'good'}`} role="status">{note.text}</p>}
            <div className="row"><button className="btn primary" onClick={async () => { await supabase.auth.signOut(); go('in') }}>Go to sign in</button><button className="btn" onClick={resend} disabled={busy}>Send it again</button></div>
          </div>
        ) : mode === 'reset-sent' ? (
          <div className="inner">
            <MailCheck size={36} color="var(--primary)" aria-hidden />
            <h2>Check your email</h2>
            <p>If <b>{email}</b> has an account, a link to set a new password is on its way. Open it on this device.</p>
            <button className="btn" onClick={() => go('in')}>Back to sign in</button>
          </div>
        ) : (
          <form onSubmit={submit}>
            <h2 style={{ fontSize: '1.6rem' }}>{recovering ? 'Set a new password' : mode === 'in' ? 'Sign in' : mode === 'up' ? 'Create your account' : 'Reset your password'}</h2>
            {note && <p className={`notice ${note.bad ? 'bad' : ''}`} role={note.bad ? 'alert' : 'status'}>{note.text}</p>}
            {mode === 'up' && !recovering && <Field label="Name"><input required maxLength={80} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} /></Field>}
            {!recovering && <Field label="Email"><input required type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>}
            {(mode !== 'forgot' || recovering) && (
              <Field label={recovering ? 'New password' : 'Password'} hint={mode === 'up' || recovering ? 'At least 8 characters' : undefined}>
                <input required type="password" minLength={mode === 'up' || recovering ? 8 : undefined} autoComplete={mode === 'in' && !recovering ? 'current-password' : 'new-password'} value={password} onChange={(e) => setPassword(e.target.value)} />
              </Field>
            )}
            {mode === 'up' && !recovering && <label className="check"><input type="checkbox" checked={teacher} onChange={(e) => setTeacher(e.target.checked)} /><span>I'm a teacher<br /><small className="muted">The site owner approves teacher accounts. You can use everything else while you wait.</small></span></label>}
            <button className="btn primary" disabled={busy}>{busy ? 'One moment…' : recovering ? 'Save password' : mode === 'in' ? 'Sign in' : mode === 'up' ? 'Create account' : 'Send reset link'}</button>
            {!recovering && <div className="row between">
              {mode === 'in' ? <><button type="button" className="btn quiet" style={{ paddingInline: 0 }} onClick={() => go('up')}>Create an account</button><button type="button" className="btn quiet" style={{ paddingInline: 0 }} onClick={() => go('forgot')}>Forgot password</button></>
                : <button type="button" className="btn quiet" style={{ paddingInline: 0 }} onClick={() => go('in')}>I already have an account</button>}
            </div>}
          </form>
        )}
      </main>
    </div>
  )
}
/** The night panel stays dark in both themes, so its moon sets its own colours. */
function SkyMoon(props: { lit: number; waxing: boolean; size?: number }) {
  return <span style={{ display: 'block', ['--moon' as string]: '#f0d791', ['--moon-shade' as string]: '#223049' }}><Moon size={props.size ?? '100%'} lit={props.lit} waxing={props.waxing} /></span>
}
