import type { Session } from '@supabase/supabase-js'
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { supabase } from './supabase'
import type { Profile } from './types'

interface Auth {
  ready: boolean; session: Session | null; profile: Profile | null; roles: string[]
  isTeacher: boolean; isAdmin: boolean; recovering: boolean; problem: string
  refresh: () => Promise<void>; endRecovery: () => void
}
const Context = createContext<Auth | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [known, setKnown] = useState(false)
  const [profile, setProfile] = useState<Profile | null>(null)
  const [roles, setRoles] = useState<string[]>([])
  const [loadedFor, setLoadedFor] = useState('')
  const [recovering, setRecovering] = useState(false)
  const [problem, setProblem] = useState('')
  const uid = session?.user.email_confirmed_at ? session.user.id : ''

  useEffect(() => {
    void supabase.auth.getSession().then(({ data }) => { setSession(data.session); setKnown(true) })
    const { data } = supabase.auth.onAuthStateChange((event, next) => {
      setSession(next)
      if (event === 'PASSWORD_RECOVERY') setRecovering(true)
    })
    return () => data.subscription.unsubscribe()
  }, [])

  const refresh = useCallback(async () => {
    if (!uid) return
    const [p, r] = await Promise.all([
      supabase.from('profiles').select('id,email,display_name,wants_teacher').eq('id', uid).maybeSingle(),
      supabase.from('user_roles').select('role').eq('user_id', uid),
    ])
    setProblem(p.error || r.error ? 'Your account could not be loaded. Check your connection and reload the page.' : '')
    if (p.data) setProfile(p.data as Profile)
    setRoles(((r.data ?? []) as { role: string }[]).map((x) => x.role))
    setLoadedFor(uid)
  }, [uid])
  useEffect(() => { if (uid) void refresh(); else { setProfile(null); setRoles([]); setLoadedFor('') } }, [uid, refresh])

  const value = useMemo<Auth>(() => ({
    ready: known && (!uid || loadedFor === uid), session, profile, roles, problem, recovering, refresh,
    isTeacher: roles.includes('teacher'), isAdmin: roles.includes('admin'), endRecovery: () => setRecovering(false),
  }), [known, uid, loadedFor, session, profile, roles, problem, recovering, refresh])
  return <Context.Provider value={value}>{children}</Context.Provider>
}
export function useAuth() {
  const v = useContext(Context)
  if (!v) throw new Error('useAuth needs AuthProvider')
  return v
}
