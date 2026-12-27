import { createClient } from '@supabase/supabase-js'

// Both values are public by design: the database rules decide what each person can read.
const url = import.meta.env.VITE_SUPABASE_URL ?? 'https://c--c4a46443-f416-44d1-8631-0b87a57f1498-prod.lovable.cloud'
const key = import.meta.env.VITE_SUPABASE_KEY ?? 'sb_publishable_Di3IG1gncrXD1gteCw0VnA_knVSmRzi'

export const supabase = createClient(url, key, {
  auth: { flowType: 'pkce', detectSessionInUrl: true, persistSession: true, autoRefreshToken: true },
})
export const siteUrl = () => location.origin + import.meta.env.BASE_URL

/** Turns any backend error into a sentence a person can act on. */
export function explain(error: unknown): string {
  const text = error instanceof Error ? error.message : String((error as { message?: string })?.message ?? error)
  if (/failed to fetch|networkerror|load failed/i.test(text)) return 'No connection. Check your internet and try again.'
  if (/invalid login credentials/i.test(text)) return 'That email and password do not match an account.'
  if (/email not confirmed/i.test(text)) return 'Confirm your email first. Open the link we sent you, then sign in.'
  if (/already registered/i.test(text)) return 'That email already has an account. Sign in instead.'
  if (/rate limit|too many/i.test(text)) return 'Too many tries. Wait a few minutes, then try again.'
  if (/row-level security|permission denied/i.test(text)) return 'Your account is not allowed to do that.'
  if (/exceeded the maximum allowed size/i.test(text)) return 'That file is too big. The limit is 25 MB.'
  return text
}

type Result<T> = PromiseLike<{ data: T | null; error: { message: string } | null }>
/** Runs a query and throws a readable error if it fails. */
export async function run<T>(query: Result<T>): Promise<T> {
  const { data, error } = await query
  if (error) throw new Error(explain(error))
  return data as T
}
