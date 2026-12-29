import { run, supabase } from './supabase'

/** Loads the bank when the published site has more papers than the database. Returns the number of papers if it did. */
export async function updatePack(starting: () => void): Promise<number> {
  const res = await fetch(`${import.meta.env.BASE_URL}bank.json`, { cache: 'no-cache' })
  if (!res.ok) return 0
  const { counts } = (await res.json()) as { counts: Record<string, number> }
  const have = (await run(supabase.from('papers').select('id').limit(1000))) as { id: string }[]
  if (have.length >= counts.papers) return 0
  starting()
  await loadPack(() => {})
  const { clearCache } = await import('./data')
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
  for (const t of pack.tables) for (let i = 0; i < t.rows.length; i += t.name === 'papers' ? 20 : 200) {
    const part = t.rows.slice(i, i + (t.name === 'papers' ? 20 : 200))
    await run(supabase.from(t.name).upsert(part))
    done += part.length; progress(`Loading ${Math.round((done / total) * 100)}%`)
  }
  return pack.tables.find((t) => t.name === 'questions')?.rows.length ?? 0
}
