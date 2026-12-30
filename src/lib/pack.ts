import { all, clearCache } from './data'
import { run, supabase } from './supabase'

const MARK = 'artemis-bank'
const remember = (version?: string) => { try { if (version) localStorage.setItem(MARK, version); return localStorage.getItem(MARK) } catch { return null } }

/** Loads the bank when the published site has a newer one than the database. Returns the number of papers if it did. */
export async function updatePack(starting: () => void): Promise<number> {
  const res = await fetch(`${import.meta.env.BASE_URL}bank.json`, { cache: 'no-cache' })
  if (!res.ok) return 0
  const { version, counts } = (await res.json()) as { version: string; counts: Record<string, number> }
  const { count, error } = await supabase.from('papers').select('id', { count: 'exact', head: true })
  if (error) throw error
  const last = remember()
  if ((count === null || count === counts.papers) && (!last || last === version)) { remember(version); return 0 }
  starting()
  await loadPack(() => {})
  remember(version)
  clearCache()
  return counts.papers
}

interface Pack { version: string; tables: { name: string; rows: Record<string, unknown>[] }[] }
/**
 * The subject list and question bank ship as one encrypted file. Only an admin
 * can read the key (in app_config), so nothing in it is readable without an account.
 */
export async function loadPack(progress: (text: string) => void): Promise<number> {
  const key = (await run(supabase.from('app_config').select('value').eq('key', 'pack_key').maybeSingle())) as { value: string } | null
  if (!key) throw new Error('The key for the question bank is missing.')
  progress('Downloading')
  const res = await fetch(`${import.meta.env.BASE_URL}bank.bin`, { cache: 'no-cache' })
  if (!res.ok) throw new Error('The question bank file could not be downloaded.')
  const bytes = new Uint8Array(await res.arrayBuffer())
  const raw = Uint8Array.from(atob(key.value), (c) => c.charCodeAt(0))
  const aes = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt'])
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, 12) }, aes, bytes.slice(12))
  const pack = JSON.parse(await new Response(new Blob([plain]).stream().pipeThrough(new DecompressionStream('gzip'))).text()) as Pack
  const total = pack.tables.reduce((n, t) => n + t.rows.length, 0)
  let done = 0
  // Tables go in order, because questions need their topics first. Rows within a table can go side by side.
  for (const t of pack.tables) {
    const size = t.name === 'papers' ? 20 : 200
    const parts = Array.from({ length: Math.ceil(t.rows.length / size) }, (_, i) => t.rows.slice(i * size, (i + 1) * size))
    const worker = async () => {
      for (let part = parts.shift(); part; part = parts.shift()) {
        await run(supabase.from(t.name).upsert(part))
        done += part.length; progress(`Loading ${Math.round((done / total) * 100)}%`)
      }
    }
    await Promise.all([worker(), worker(), worker(), worker()])
  }
  // Papers that are no longer in the file have been replaced. People's own copies are kept in their exams.
  const keep = new Set(pack.tables.find((t) => t.name === 'papers')?.rows.map((r) => r.id as string))
  const old = (await all<{ id: string }>((a, b) => supabase.from('papers').select('id').order('id').range(a, b))).filter((p) => !keep.has(p.id)).map((p) => p.id)
  for (let i = 0; i < old.length; i += 100) await run(supabase.from('papers').delete().in('id', old.slice(i, i + 100)))
  return pack.tables.find((t) => t.name === 'questions')?.rows.length ?? 0
}
