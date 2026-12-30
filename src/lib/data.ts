import { useCallback, useEffect, useRef, useState } from 'react'
import { explain, run, supabase } from './supabase'
import type { Question, Subject, Topic, Variant } from './types'

export function useLoad<T>(load: () => Promise<T>, deps: unknown[]) {
  const [state, setState] = useState<{ data?: T; error?: string; loading: boolean }>({ loading: true })
  const turn = useRef(0)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const reload = useCallback(async () => {
    const mine = ++turn.current
    setState((s) => ({ ...s, loading: true, error: undefined }))
    try {
      const data = await load()
      if (mine === turn.current) setState({ data, loading: false })
    } catch (e) {
      if (mine === turn.current) setState((s) => ({ ...s, error: explain(e), loading: false }))
    }
  }, deps)
  useEffect(() => { void reload(); return () => { turn.current++ } }, [reload])
  const setData = useCallback((fn: (d: T) => T) => setState((s) => (s.data === undefined ? s : { ...s, data: fn(s.data) })), [])
  return { ...state, reload, setData }
}

/** The API returns at most 1,000 rows at a time, so long lists are read in pages. */
export async function all<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<T[]> {
  const get = async (n: number) => (await run(page(n * 1000, n * 1000 + 999))) as T[]
  const rows = await get(0)
  if (rows.length < 1000) return rows
  // Long tables are read several pages at a time.
  for (let n = 1; ; n += 6) {
    const parts = await Promise.all([0, 1, 2, 3, 4, 5].map((i) => get(n + i)))
    for (const p of parts) rows.push(...p)
    if (parts.some((p) => p.length < 1000)) return rows
  }
}

// The catalogue rarely changes, so it is read once per visit and dropped on sign-out.
let cache: { subjects?: Promise<Subject[]>; topics?: Promise<Topic[]>; counts?: Promise<Record<string, number>>; papers?: Promise<Record<string, Record<string, number>>> } = {}
export const clearCache = () => { cache = {} }
supabase.auth.onAuthStateChange((e) => { if (e === 'SIGNED_OUT' || e === 'SIGNED_IN') clearCache() })
function keep<K extends keyof typeof cache>(key: K, make: () => NonNullable<(typeof cache)[K]>): NonNullable<(typeof cache)[K]> {
  const hit = (cache[key] ??= make()) as NonNullable<(typeof cache)[K]>
  void (hit as Promise<unknown>).catch(() => { delete cache[key] })
  return hit
}
export const getSubjects = () => keep('subjects', () => all<Subject>((a, b) => supabase.from('subjects').select('*').order('name').order('id').range(a, b)))
export const getTopics = () => keep('topics', () => all<Topic>((a, b) => supabase.from('topics').select('*').order('family').order('position').range(a, b)))
/** Number of public questions per topic, and per topic at each level ("topic:igcse"). */
export const getCounts = () => keep('counts', async () => {
  const rows = await all<{ topic_id: string; levels: string[] }>((a, b) => supabase.from('questions').select('topic_id,levels').eq('is_public', true).order('id').range(a, b))
  const out: Record<string, number> = {}
  for (const r of rows) for (const k of [r.topic_id, ...r.levels.map((l) => `${r.topic_id}:${l}`)]) out[k] = (out[k] ?? 0) + 1
  return out
})
/** Number of ready-made papers per subject and level. */
export const getPaperCounts = () => keep('papers', async () => {
  const rows = await all<{ family: string; levels: string[] }>((a, b) => supabase.from('papers').select('family,levels').order('id').range(a, b))
  const out: Record<string, Record<string, number>> = {}
  for (const r of rows) for (const l of r.levels) {
    const at = (out[r.family] ??= {})
    at[l] = (at[l] ?? 0) + 1
  }
  return out
})
export const getVariants = (ids: string[]) =>
  ids.length ? all<Variant>((a, b) => supabase.from('question_variants').select('*').in('question_id', ids).order('question_id').order('position').range(a, b)) : Promise.resolve([])

export interface Pick { family: string; topics: string[]; level: string; difficulty: number[]; mine?: boolean }
export async function findQuestions(p: Pick): Promise<Question[]> {
  return all<Question>((a, b) => {
    let q = supabase.from('questions').select('*').eq('family', p.family)
    if (p.topics.length) q = q.in('topic_id', p.topics)
    if (p.level) q = q.contains('levels', [p.level])
    if (p.difficulty.length) q = q.in('difficulty', p.difficulty)
    return q.order('id').range(a, b)
  })
}

export interface Mastery { won: number; marks: number; tries: number }
/** Marks won per topic, counting recent work more than old work. */
export async function getMastery(): Promise<Record<string, Mastery>> {
  const rows = (await run(supabase.from('practice_log').select('topic_id,awarded,marks,created_at').order('created_at', { ascending: false }).limit(1000))) as
    { topic_id: string | null; awarded: number; marks: number }[]
  const out: Record<string, Mastery> = {}
  for (const r of rows) {
    if (!r.topic_id) continue
    const m = (out[r.topic_id] ??= { won: 0, marks: 0, tries: 0 })
    const weight = 0.9 ** m.tries
    m.won += Number(r.awarded) * weight; m.marks += r.marks * weight; m.tries++
  }
  return out
}
/** From 0 to 1. A topic needs several tries before all five tally marks fill. */
export const phase = (m?: Mastery) => (m && m.marks ? (m.won / m.marks) * Math.min(1, m.tries / 5) : 0)
