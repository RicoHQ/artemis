import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { beforeAll, describe, expect, it } from 'vitest'

const db = new PGlite()
const ids = {
  admin: '00000000-0000-4000-8000-000000000001',
  teacher: '00000000-0000-4000-8000-000000000002',
  ann: '00000000-0000-4000-8000-000000000003',
  bob: '00000000-0000-4000-8000-000000000004',
  unverified: '00000000-0000-4000-8000-000000000005',
}
type Who = keyof typeof ids | 'anon'

async function as<T = Record<string, any>>(who: Who, sql: string, params: unknown[] = []): Promise<T[]> {
  return db.transaction(async (tx) => {
    await tx.query(`select set_config('request.uid', $1, true)`, [who === 'anon' ? '' : ids[who]])
    await tx.exec(`set local role ${who === 'anon' ? 'anon' : 'authenticated'}`)
    return (await tx.query<T>(sql, params)).rows
  }) as Promise<T[]>
}

beforeAll(async () => {
  await db.exec(`
    create role anon; create role authenticated;
    create schema auth; create schema storage;
    grant usage on schema public, auth, storage to anon, authenticated;
    create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz, raw_user_meta_data jsonb default '{}');
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.uid', true), '')::uuid $$;
    create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects (id uuid default gen_random_uuid(), bucket_id text, name text);
    alter table storage.objects enable row level security;
    create function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
    alter default privileges in schema public grant all on tables to anon, authenticated;
    alter default privileges in schema public grant execute on functions to anon, authenticated;
  `)
  await db.exec(readFileSync('backend/schema.sql', 'utf8'))
  await db.exec(`grant all on storage.objects to authenticated, anon;
    insert into public.admin_emails values ('Admin@x.test');
    insert into public.app_config values ('pack_key', 'secret');
    insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data) values
     ('${ids.admin}', 'admin@x.test', now(), '{"display_name":"Ada"}'),
     ('${ids.teacher}', 't@x.test', now(), '{"wants_teacher":"true"}'),
     ('${ids.ann}', 'ann@x.test', now(), '{}'), ('${ids.bob}', 'bob@x.test', now(), '{}'),
     ('${ids.unverified}', 'new@x.test', null, '{}');
    insert into public.topics values ('maths-algebra', 'Mathematics', 'Algebra', 1);
    insert into public.questions (id, family, topic_id, type, marks, stem, is_public) values ('q1', 'Mathematics', 'maths-algebra', 'numeric', 2, 'x', true);
  `)
})

describe('signed-out and unverified visitors', () => {
  it('cannot read any table', async () => {
    const tables = (await db.query<{ t: string }>(`select tablename t from pg_tables where schemaname = 'public'`)).rows
    expect(tables.length).toBe(22)
    for (const { t } of tables) await expect(as('anon', `select * from public.${t}`), t).rejects.toThrow(/permission denied/)
    for (const { t } of tables.filter((x) => x.t !== 'admin_emails')) expect(await as('unverified', `select * from public.${t}`), t).toEqual([])
  })
  it('cannot call actions', async () => {
    await expect(as('anon', `select public.join_class('x')`)).rejects.toThrow(/permission denied/)
    await expect(as('unverified', `select public.join_class('x')`)).rejects.toThrow(/Confirm your email/)
  })
  it('has row-level security on every table', async () => {
    const r = await db.query(`select relname from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r' and not relrowsecurity`)
    expect(r.rows).toEqual([])
  })
})

describe('roles', () => {
  it('gives admin only to the listed email and hides config from others', async () => {
    expect((await as('admin', `select role from public.user_roles where user_id = auth.uid() order by role`)).map((r) => r.role)).toEqual(['student', 'teacher', 'admin'])
    expect(await as('teacher', `select * from public.app_config`)).toEqual([])
    expect(await as('admin', `select * from public.app_config`)).toHaveLength(1)
    await expect(as('admin', `select * from public.admin_emails`)).rejects.toThrow(/permission denied/)
  })
  it('stops people promoting themselves', async () => {
    await expect(as('ann', `insert into public.user_roles values ('${ids.ann}', 'admin')`)).rejects.toThrow(/permission denied/)
    await expect(as('ann', `select public.set_teacher('${ids.ann}', true)`)).rejects.toThrow(/Only an admin/)
    await expect(as('ann', `insert into public.classes (name) values ('Mine')`)).rejects.toThrow(/row-level security/)
    await expect(as('ann', `update public.profiles set email = 'x' where id = auth.uid()`)).rejects.toThrow(/permission denied/)
  })
  it('lets the admin approve a teacher', async () => {
    await as('admin', `select public.set_teacher('${ids.teacher}', true)`)
    expect(await as('teacher', `select 1 from public.user_roles where role = 'teacher'`)).toHaveLength(1)
  })
})

describe('private library', () => {
  it('shows documents and files only to their owner', async () => {
    await as('ann', `insert into public.documents (title, path) values ('Mine', '${ids.ann}/a.pdf')`)
    await as('ann', `insert into storage.objects (bucket_id, name) values ('library', '${ids.ann}/a.pdf')`)
    for (const who of ['bob', 'teacher', 'admin'] as const) {
      expect(await as(who, `select * from public.documents`)).toEqual([])
      expect(await as(who, `select * from storage.objects where bucket_id = 'library'`)).toEqual([])
    }
    await expect(as('bob', `insert into storage.objects (bucket_id, name) values ('library', '${ids.ann}/b.pdf')`)).rejects.toThrow(/row-level security/)
    await expect(as('bob', `insert into public.documents (title, path, owner_id) values ('x', 'x', '${ids.ann}')`)).rejects.toThrow(/row-level security/)
  })
})

describe('question bank', () => {
  it('lets people add private questions but not public ones', async () => {
    await as('ann', `insert into public.questions (id, family, type, marks, stem, owner_id) values ('mine', 'Physics', 'written', 1, 's', auth.uid())`)
    expect(await as('bob', `select * from public.questions where id = 'mine'`)).toEqual([])
    await expect(as('ann', `insert into public.questions (family, type, marks, stem, owner_id, is_public) values ('Physics', 'written', 1, 's', auth.uid(), true)`)).rejects.toThrow(/row-level security/)
    await expect(as('ann', `update public.questions set is_public = true where id = 'mine'`)).rejects.toThrow(/row-level security/)
    await as('admin', `insert into public.questions (id, family, type, marks, stem, is_public) values ('q2', 'Physics', 'mcq', 1, 's', true)`)
    await as('admin', `insert into public.question_variants (question_id, kind, stem) values ('q2', 'wording', 's2')`)
    expect(await as('bob', `select * from public.question_variants`)).toHaveLength(1)
    await expect(as('bob', `insert into public.question_variants (question_id, kind, stem) values ('q2', 'wording', 's3')`)).rejects.toThrow(/row-level security/)
  })
})

describe('practice papers', () => {
  it('can be read by verified people and changed only by the admin', async () => {
    await as('admin', `insert into public.papers (id, family, levels, number, title, duration_min, total_marks) values ('p1', 'Physics', '{igcse}', 1, 'Paper', 30, 20)`)
    expect(await as('ann', `select id from public.papers`)).toHaveLength(1)
    expect(await as('unverified', `select id from public.papers`)).toEqual([])
    await expect(as('teacher', `insert into public.papers (id, family, levels, number, title, duration_min, total_marks) values ('p2', 'x', '{igcse}', 1, 'x', 30, 20)`)).rejects.toThrow(/row-level security/)
    expect(await as('ann', `delete from public.papers returning id`)).toEqual([])
  })
})

describe('assigned exam from start to finish', () => {
  let cls = '', code = '', exam = '', asg = '', att = '', items: any[] = []
  it('hides answers until the work is returned', async () => {
    ;[{ id: cls, join_code: code }] = (await as('teacher', `insert into public.classes (name) values ('10B') returning id, join_code`)) as any
    expect(code).toMatch(/^[A-Z2-9]{7}$/)
    ;[{ id: exam }] = (await as('teacher', `insert into public.exams (title, family) values ('Test', 'Physics') returning id`)) as any
    items = await as('teacher', `insert into public.exam_items (exam_id, position, type, marks, stem) values ('${exam}', 1, 'mcq', 1, 'a'), ('${exam}', 2, 'numeric', 2, 'b'), ('${exam}', 3, 'written', 3, 'c') returning id, type`)
    for (const [i, a] of ['{"value":"B"}', '{"value":4.5,"tolerance":0.05}', '{}'].entries())
      await as('teacher', `insert into public.exam_keys (item_id, answer) values ('${items[i].id}', '${a}')`)
    ;[{ id: asg }] = (await as('teacher', `insert into public.assignments (class_id, exam_id) values ('${cls}', '${exam}') returning id`)) as any
    expect(await as('ann', `select * from public.exam_items`)).toEqual([])
    await as('ann', `select public.join_class('${code.toLowerCase()}')`)
    expect(await as('ann', `select * from public.exam_items`)).toHaveLength(3)
    expect(await as('ann', `select * from public.exam_keys`)).toEqual([])
    expect(await as('bob', `select * from public.exam_items`)).toEqual([])
    await expect(as('bob', `select public.start_attempt('${exam}', '${asg}')`)).rejects.toThrow(/not open/)
  })
  it('marks automatic answers and locks the attempt', async () => {
    ;[{ id: att }] = (await as('ann', `select public.start_attempt('${exam}', '${asg}') id`)) as any
    expect((await as('ann', `select public.start_attempt('${exam}', '${asg}') id`))[0].id).toBe(att)
    await as('ann', `update public.attempts set answers = $1 where id = $2`, [{ [items[0].id]: { value: 'b' }, [items[1].id]: { value: '4.52 N' }, [items[2].id]: { value: 'words' } }, att])
    await expect(as('ann', `update public.attempts set status = 'returned' where id = '${att}'`)).rejects.toThrow(/permission denied/)
    await as('ann', `insert into storage.objects (bucket_id, name) values ('answers', '${ids.ann}/${att}/p.jpg')`)
    await as('ann', `select public.submit_attempt('${att}')`)
    expect((await as('ann', `select status, total::int from public.attempts`))[0]).toEqual({ status: 'submitted', total: 3 })
    expect(await as('ann', `update public.attempts set answers = '{}' where id = '${att}' returning id`)).toEqual([])
    expect(await as('ann', `select * from public.attempt_marks`)).toEqual([])
    expect(await as('ann', `select * from public.exam_keys`)).toEqual([])
    await expect(as('ann', `insert into storage.objects (bucket_id, name) values ('answers', '${ids.ann}/${att}/late.jpg')`)).rejects.toThrow(/row-level security/)
  })
  it('lets only the class teacher mark and return it', async () => {
    expect(await as('teacher', `select * from storage.objects where bucket_id = 'answers'`)).toHaveLength(1)
    expect(await as('bob', `select * from storage.objects`)).toEqual([])
    await expect(as('ann', `insert into public.attempt_marks (attempt_id, item_id, awarded) values ('${att}', '${items[2].id}', 3)`)).rejects.toThrow(/row-level security/)
    await expect(as('ann', `select public.return_attempt('${att}')`)).rejects.toThrow(/cannot return/)
    await as('teacher', `insert into public.attempt_marks (attempt_id, item_id, awarded) values ('${att}', '${items[2].id}', 2)`)
    await as('teacher', `select public.return_attempt('${att}', 'Good')`)
    expect((await as('ann', `select status, total::int, feedback from public.attempts`))[0]).toEqual({ status: 'returned', total: 5, feedback: 'Good' })
    expect(await as('ann', `select * from public.exam_keys`)).toHaveLength(3)
    expect(await as('ann', `select * from public.attempt_marks`)).toHaveLength(3)
  })
})

describe('number answers', () => {
  it.each([
    ['4.5', 4.5, 0, true], ['4,500', 4500, 0, true], ['3 x 10^8 m/s', 3e8, 0, true], ['3×10^8', 3e8, 0, true], ['−2', -2, 0, true],
    ['3/4', 0.75, 0, true], ['x = 7', 7, 0, true], ['$12.50', 12.5, 0, true], ['', 0, 0, false], ['abc', 0, 0, false], ['4.6', 4.5, 0.05, false], ['1/0', 1, 0, false],
  ])('%s', async (given, value, tolerance, ok) => {
    const r = await as('ann', `select public.answer_is_right('numeric', $1, $2) ok`, [{ value, tolerance }, given])
    expect(r[0].ok).toBe(ok)
  })
})

describe('deleting an account', () => {
  it('removes everything that belonged to it', async () => {
    await as('ann', `select public.delete_my_account()`)
    for (const t of ['profiles', 'user_roles']) expect((await db.query(`select * from public.${t} where ${t === 'profiles' ? 'id' : 'user_id'} = '${ids.ann}'`)).rows).toEqual([])
    expect((await db.query(`select * from public.documents`)).rows).toEqual([])
  })
})
