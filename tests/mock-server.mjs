// A local stand-in for the backend: real schema and privacy rules in PGlite,
// with just enough of the REST, auth and storage APIs for browser tests.
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'

const db = new PGlite()
await db.exec(`
  create role anon; create role authenticated; create schema auth; create schema storage;
  grant usage on schema public, auth, storage to anon, authenticated;
  create table auth.users (id uuid primary key default gen_random_uuid(), email text unique, password text, email_confirmed_at timestamptz, raw_user_meta_data jsonb default '{}');
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.uid', true), '')::uuid $$;
  create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (id uuid default gen_random_uuid(), bucket_id text, name text, unique (bucket_id, name));
  alter table storage.objects enable row level security;
  create function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
  alter default privileges in schema public grant all on tables to anon, authenticated;`)
await db.exec(readFileSync('backend/schema.sql', 'utf8'))
await db.exec(`grant all on storage.objects to authenticated;
  insert into public.admin_emails values ('admin@artemis.test');
  insert into public.app_config values ('pack_key', '${readFileSync('pack-key.txt', 'utf8').trim()}');`)
const files = new Map(); const signed = new Map()
const id = (s) => { if (!/^[a-z_]+$/.test(s)) throw new Error(`bad name ${s}`); return `"${s}"` }
const as = (uid, fn) => db.transaction(async (tx) => { await tx.query(`select set_config('request.uid', $1, true)`, [uid ?? '']); await tx.exec(`set local role ${uid ? 'authenticated' : 'anon'}`); return fn(tx) })
const user = (u) => ({ id: u.id, aud: 'authenticated', role: 'authenticated', email: u.email, email_confirmed_at: u.email_confirmed_at, user_metadata: u.raw_user_meta_data, app_metadata: {}, created_at: new Date().toISOString() })
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
const session = (u) => { const exp = Math.floor(Date.now() / 1000) + 3600; return { access_token: `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: u.id, exp, role: 'authenticated' })}.sig`, token_type: 'bearer', expires_in: 3600, expires_at: exp, refresh_token: u.id, user: user(u) } }
const who = (req) => { try { return JSON.parse(Buffer.from((req.headers.authorization ?? '').split('.')[1], 'base64url')).sub } catch { return null } }

function where(params, args) {
  const out = []
  for (const [k, raw] of params) {
    if (['select', 'order', 'limit', 'offset', 'on_conflict', 'columns'].includes(k)) continue
    const [, op, v] = raw.match(/^(\w+)\.(.*)$/s)
    if (op === 'is') out.push(`${id(k)} is ${v === 'null' ? 'null' : 'not null'}`)
    else if (op === 'in') { const list = v.slice(1, -1).match(/"(?:[^"\\]|\\.)*"|[^,]+/g)?.map((x) => x.replace(/^"|"$/g, '')) ?? []; args.push(list); out.push(`${id(k)}::text = any($${args.length}::text[])`) }
    else if (op === 'cs') { args.push(v.slice(1, -1).split(',').map((x) => x.replace(/^"|"$/g, ''))); out.push(`${id(k)} @> $${args.length}::text[]`) }
    else { args.push(v); out.push(`${id(k)}::text ${{ eq: '=', neq: '<>', gte: '>=', lte: '<=' }[op]} $${args.length}::text`) }
  }
  return out.length ? ` where ${out.join(' and ')}` : ''
}
const cols = (s) => (!s || s === '*' ? '*' : s.split(',').map(id).join(','))
async function rest(req, url, body) {
  const table = url.pathname.split('/')[3]; const p = url.searchParams; const uid = who(req); const prefer = req.headers.prefer ?? ''
  if (table === 'rpc') { const fn = id(url.pathname.split('/')[4]); const a = Object.entries(body ?? {}); const r = await as(uid, (tx) => tx.query(`select public.${fn}(${a.map(([k], i) => `${id(k)} => $${i + 1}`).join(',')}) as v`, a.map(([, v]) => v))); return r.rows[0].v }
  const args = []
  if (req.method === 'GET') {
    const order = p.get('order') ? ` order by ${p.get('order').split(',').map((o) => { const [c, d] = o.split('.'); return `${id(c)} ${d === 'desc' ? 'desc' : 'asc'}` }).join(',')}` : ''
    return (await as(uid, (tx) => tx.query(`select ${cols(p.get('select'))} from public.${id(table)}${where(p, args)}${order} limit ${Math.min(1000, Number(p.get('limit') ?? 1000))} offset ${Number(p.get('offset') ?? 0)}`, args))).rows
  }
  if (req.method === 'HEAD') return { count: (await as(uid, (tx) => tx.query(`select count(*)::int n from public.${id(table)}${where(p, args)}`, args))).rows[0].n }
  const back = prefer.includes('return=representation') ? ` returning ${cols(p.get('select'))}` : ''
  if (req.method === 'POST') {
    const list = Array.isArray(body) ? body : [body]; const keys = [...new Set(list.flatMap(Object.keys))]
    const pk = prefer.includes('merge-duplicates') ? (await db.query(`select a.attname c from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey) where i.indrelid = $1::regclass and i.indisprimary`, [`public.${table}`])).rows.map((r) => r.c) : null
    args.push(JSON.stringify(list))
    const up = pk ? ` on conflict (${pk.map(id).join(',')}) do update set ${keys.map((k) => `${id(k)} = excluded.${id(k)}`).join(',')}` : ''
    return (await as(uid, (tx) => tx.query(`insert into public.${id(table)} (${keys.map(id).join(',')}) select ${keys.map(id).join(',')} from jsonb_populate_recordset(null::public.${id(table)}, $1::jsonb)${up}${back}`, args))).rows
  }
  if (req.method === 'PATCH') {
    args.push(JSON.stringify(body)); const keys = Object.keys(body)
    const set = keys.map((k) => `${id(k)} = (select r.${id(k)} from jsonb_populate_record(null::public.${id(table)}, $1::jsonb) r)`).join(',')
    return (await as(uid, (tx) => tx.query(`update public.${id(table)} set ${set}${where(p, args)}${back}`, args))).rows
  }
  if (req.method !== 'DELETE') throw new Error(`Not supported: ${req.method}`)
  return (await as(uid, (tx) => tx.query(`delete from public.${id(table)}${where(p, args)}${back}`, args))).rows
}
async function auth(req, url, body) {
  const path = url.pathname.replace('/auth/v1/', '')
  if (path === 'signup') {
    const old = (await db.query('select * from auth.users where email = $1', [body.email])).rows[0]
    if (old) return user(old)
    return user((await db.query('insert into auth.users (email, password, raw_user_meta_data) values ($1, $2, $3) returning *', [body.email.toLowerCase(), body.password, body.data ?? {}])).rows[0])
  }
  if (path === 'token') {
    const refresh = url.searchParams.get('grant_type') === 'refresh_token'
    const u = (await db.query(`select * from auth.users where ${refresh ? 'id::text' : 'email'} = $1`, [refresh ? body.refresh_token : body.email.toLowerCase()])).rows[0]
    if (!u || (!refresh && u.password !== body.password)) throw Object.assign(new Error('Invalid login credentials'), { status: 400 })
    if (!u.email_confirmed_at) throw Object.assign(new Error('Email not confirmed'), { status: 400 })
    return session(u)
  }
  if (path === 'user') return user((await db.query('select * from auth.users where id = $1', [who(req)])).rows[0])
  return {}
}
async function storage(req, url, raw) {
  const path = decodeURIComponent(url.pathname.replace('/storage/v1/object/', '')); const uid = who(req)
  if (path.startsWith('sign/') && req.method === 'GET') return signed.get(url.searchParams.get('token'))
  if (path.startsWith('sign/')) { const [, bucket, ...n] = path.split('/'); const r = await as(uid, (tx) => tx.query('select 1 from storage.objects where bucket_id = $1 and name = $2', [bucket, n.join('/')])); if (!r.rows.length) throw Object.assign(new Error('Object not found'), { status: 404 }); const token = randomUUID(); signed.set(token, files.get(`${bucket}/${n.join('/')}`)); return { signedURL: `/object/sign/${path.slice(5)}?token=${token}` } }
  const [bucket, ...n] = path.split('/'); const name = n.join('/')
  if (req.method === 'POST') {
    let data = raw; let type = req.headers['content-type']
    if (type?.startsWith('multipart/')) { const form = await new Response(raw, { headers: { 'content-type': type } }).formData(); const f = [...form.values()].find((x) => typeof x !== 'string'); data = Buffer.from(await f.arrayBuffer()); type = f.type }
    await as(uid, (tx) => tx.query('insert into storage.objects (bucket_id, name) values ($1, $2)', [bucket, name])); files.set(path, { data, type }); return { Key: path, Id: randomUUID() }
  }
  if (req.method === 'DELETE') { const names = JSON.parse(raw.toString()).prefixes; await as(uid, (tx) => tx.query('delete from storage.objects where bucket_id = $1 and name = any($2::text[])', [bucket, names])); return [] }
  const r = await as(uid, (tx) => tx.query('select 1 from storage.objects where bucket_id = $1 and name = $2', [bucket, name]))
  if (!r.rows.length) throw Object.assign(new Error('Object not found'), { status: 404 })
  return files.get(path)
}
createServer(async (req, res) => {
  const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' }
  if (req.method === 'OPTIONS') { res.writeHead(204, { ...cors, 'access-control-allow-headers': req.headers['access-control-request-headers'] ?? '*' }).end(); return }
  const parts = []; for await (const c of req) parts.push(c)
  const raw = Buffer.concat(parts); const url = new URL(req.url, 'http://x')
  try {
    if (url.pathname === '/test/confirm') { await db.query('update auth.users set email_confirmed_at = now() where email = $1', [url.searchParams.get('email')]); res.writeHead(200, cors).end('{}'); return }
    let out
    if (url.pathname.startsWith('/storage/')) out = await storage(req, url, raw)
    else { const body = raw.length ? JSON.parse(raw.toString()) : null; out = url.pathname.startsWith('/auth/') ? await auth(req, url, body) : await rest(req, url, body) }
    if (req.method === 'HEAD') { res.writeHead(200, { ...cors, 'content-range': `0-0/${out.count}` }).end(); return }
    if (out?.data) { res.writeHead(200, { ...cors, 'content-type': out.type }).end(out.data); return }
    if (url.pathname.startsWith('/rest/') && (req.headers.accept ?? '').includes('vnd.pgrst.object')) { if (out.length !== 1) { res.writeHead(406, { ...cors, 'content-type': 'application/json' }).end(JSON.stringify({ code: 'PGRST116', details: `The result contains ${out.length} rows`, message: 'Cannot coerce the result to a single JSON object' })); return } out = out[0] }
    res.writeHead(200, { ...cors, 'content-type': 'application/json' }).end(JSON.stringify(out ?? null))
  } catch (e) {
    if (!e.status) console.log(req.method, req.url.slice(0, 160), '->', e.message)
    res.writeHead(e.status ?? 400, { ...cors, 'content-type': 'application/json' }).end(JSON.stringify({ message: e.message, msg: e.message, code: e.code ?? 'x' }))
  }
}).listen(54321, () => console.log('backend stand-in ready'))
