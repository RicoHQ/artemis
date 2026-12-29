import { BookMarked, ExternalLink, FolderLock, NotebookPen, Target } from 'lucide-react'
import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { getCounts, getMastery, getSubjects, getTopics, phase, useLoad } from '../lib/data'
import { run, supabase } from '../lib/supabase'
import type { Topic } from '../lib/types'
import { boardName, levelName, plural } from '../lib/util'
import { Empty, Field, Head, Loaded, Modal, Tally, useBusy, useTalk } from '../ui/bits'

interface Ref { user_id: string; topic_id: string; book: string; pages: string }

export default function SubjectPage() {
  const { id = '' } = useParams()
  const uid = useAuth().session!.user.id
  const [editing, setEditing] = useState<Topic | null>(null)
  const state = useLoad(async () => {
    const [subjects, topics, counts, mastery, docs] = await Promise.all([
      getSubjects(), getTopics(), getCounts(), getMastery(),
      run(supabase.from('documents').select('id').eq('subject_id', id)) as Promise<{ id: string }[]>,
    ])
    const subject = subjects.find((s) => s.id === id)
    const mine = subject ? topics.filter((t) => t.family === subject.family && counts[`${t.id}:${subject.level}`]) : []
    const refs = mine.length ? (await run(supabase.from('book_refs').select('*').in('topic_id', mine.map((t) => t.id)))) as Ref[] : []
    return { subject, topics: mine, counts, mastery, docs: docs.length, refs }
  }, [id])
  return (
    <Loaded state={state}>{({ subject, topics, counts, mastery, docs, refs }) => {
      if (!subject) return <Empty title="Subject not found"><Link className="btn" to="/subjects">See all subjects</Link></Empty>
      const total = topics.reduce((n, t) => n + (counts[`${t.id}:${subject.level}`] ?? 0), 0)
      return (
        <div className="page">
          <Head title={subject.name}>{boardName[subject.board]} {subject.offered || levelName(subject)}, {subject.codes.map((c) => `${c.code}${c.label ? ` (${c.label})` : ''}`).join(', ')}</Head>
          <div className="row">
            {total > 0 && <Link className="btn primary" to={`/practice?family=${encodeURIComponent(subject.family)}&level=${subject.level}`}><Target size={19} aria-hidden />Practise</Link>}
            {total > 0 && <Link className="btn" to={`/papers?family=${encodeURIComponent(subject.family)}&level=${subject.level}`}><NotebookPen size={19} aria-hidden />Practice papers</Link>}
            {subject.papers_url && <a className="btn" href={subject.papers_url} target="_blank" rel="noreferrer"><ExternalLink size={19} aria-hidden />Official past papers</a>}
            {subject.codes.filter((c) => c.url).map((c) => <a key={c.code} className="btn" href={c.url} target="_blank" rel="noreferrer"><ExternalLink size={19} aria-hidden />Syllabus {c.code}</a>)}
            <Link className="btn" to={`/library?subject=${subject.id}`}><FolderLock size={19} aria-hidden />My papers ({docs})</Link>
          </div>
          <section className="stack">
            <h2>Topics</h2>
            {topics.length === 0 || total === 0
              ? <div className="panel"><Empty title="No questions for this subject yet"><p>You can still open the official papers, add your own to the library, and write your own questions in the exam maker.</p></Empty></div>
              : <ul className="list">{topics.map((t) => {
                const ref = refs.find((r) => r.topic_id === t.id && r.user_id === uid) ?? refs.find((r) => r.topic_id === t.id)
                return <li key={t.id} className="line">
                  <Tally level={phase(mastery[t.id])} label={`${Math.round(phase(mastery[t.id]) * 100)}% mastered`} />
                  <Link className="grow" style={{ color: 'inherit', textDecoration: 'none' }} to={`/practice?family=${encodeURIComponent(subject.family)}&topic=${t.id}&level=${subject.level}`}>
                    <b>{t.name}</b><span className="muted small" style={{ display: 'block' }}>{plural(counts[`${t.id}:${subject.level}`] ?? 0, 'question')}{ref ? `. ${ref.book}${ref.pages ? `, p. ${ref.pages}` : ''}` : ''}</span>
                  </Link>
                  <button className="btn quiet icon" aria-label={`Set textbook pages for ${t.name}`} title="Set textbook pages" onClick={() => setEditing(t)}><BookMarked size={20} /></button>
                </li>
              })}</ul>}
          </section>
          <Modal open={!!editing} onClose={() => setEditing(null)} title={`Textbook pages: ${editing?.name ?? ''}`}>
            {editing && <RefForm topic={editing} uid={uid} current={refs.find((r) => r.topic_id === editing.id && r.user_id === uid)} last={refs.find((r) => r.user_id === uid)?.book} done={() => { setEditing(null); void state.reload() }} />}
          </Modal>
        </div>
      )
    }}</Loaded>
  )
}
function RefForm({ topic, uid, current, last, done }: { topic: Topic; uid: string; current?: Ref; last?: string; done: () => void }) {
  const [book, setBook] = useState(current?.book ?? last ?? '')
  const [pages, setPages] = useState(current?.pages ?? '')
  const [busy, act] = useBusy()
  const { say } = useTalk()
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); void act(async () => {
      await run(supabase.from('book_refs').upsert({ user_id: uid, topic_id: topic.id, book: book.trim(), pages: pages.trim() })); say('Pages saved'); done()
    }) }}>
      <p className="muted">These show next to every question on this topic. If you teach a class, your students see them too.</p>
      <Field label="Book"><input required maxLength={200} value={book} onChange={(e) => setBook(e.target.value)} /></Field>
      <Field label="Pages"><input maxLength={60} placeholder="112 to 118" value={pages} onChange={(e) => setPages(e.target.value)} /></Field>
      <div className="row" style={{ justifyContent: 'flex-end' }}>
        {current && <button type="button" className="btn quiet danger" disabled={busy} onClick={() => act(async () => { await run(supabase.from('book_refs').delete().eq('user_id', uid).eq('topic_id', topic.id)); done() })}>Remove</button>}
        <button className="btn primary" disabled={busy}>Save pages</button>
      </div>
    </form>
  )
}
