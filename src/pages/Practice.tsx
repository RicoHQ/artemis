import { Bookmark, BookMarked, RefreshCw } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { findQuestions, getCounts, getTopics, getVariants, useLoad } from '../lib/data'
import { run, supabase } from '../lib/supabase'
import type { Body, Question, Topic, Variant } from '../lib/types'
import { isRight, plural, shuffle } from '../lib/util'
import { Empty, Field, Head, Loaded, Rich, useBusy, useTalk } from '../ui/bits'
import { AnswerBox, Options, PaperQuestion, Scheme, showAnswer, Steps } from '../ui/Question'

type Source = 'all' | 'saved' | 'missed'
export const difficulties = [[1, 'Easier'], [2, 'Standard'], [3, 'Harder']] as const

export default function Practice() {
  const [params, setParams] = useSearchParams()
  const [set, setSet] = useState<{ questions: Question[]; variants: Variant[] } | null>(null)
  const state = useLoad(async () => { const [topics, counts] = await Promise.all([getTopics(), getCounts()]); return { topics, counts } }, [])
  if (set) return <Runner key={set.questions.map((q) => q.id).join()} {...set} topics={state.data?.topics ?? []} leave={() => setSet(null)} />
  return (
    <div className="page">
      <Head title="Practice">Choose what to work on. Each question comes with its mark scheme and worked steps.</Head>
      <Loaded state={state}>{({ topics, counts }) => <Setup topics={topics} counts={counts} params={params} setParams={setParams} start={setSet} />}</Loaded>
    </div>
  )
}

function Setup({ topics, counts, params, setParams, start }: {
  topics: Topic[]; counts: Record<string, number>; params: URLSearchParams; setParams: ReturnType<typeof useSearchParams>[1]
  start: (s: { questions: Question[]; variants: Variant[] }) => void
}) {
  const families = useMemo(() => [...new Set(topics.filter((t) => counts[t.id]).map((t) => t.family))].sort(), [topics, counts])
  const family = params.get('family') && families.includes(params.get('family')!) ? params.get('family')! : families[0] ?? ''
  const chosen = params.getAll('topic').filter((id) => topics.some((t) => t.id === id && t.family === family))
  const level = params.get('level') ?? ''
  const [difficulty, setDifficulty] = useState<number[]>([])
  const [count, setCount] = useState(10)
  const [source, setSource] = useState<Source>('all')
  const [vary, setVary] = useState(true)
  const [busy, act] = useBusy()
  const { say } = useTalk()
  const change = (fn: (p: URLSearchParams) => void) => setParams((p) => { fn(p); return p }, { replace: true })
  if (!families.length) return <div className="panel"><Empty title="The question bank is empty"><p>The site owner still needs to load it in Settings.</p></Empty></div>

  const begin = () => act(async () => {
    let found = await findQuestions({ family, topics: chosen, level, difficulty })
    if (source !== 'all') {
      const rows = source === 'saved'
        ? ((await run(supabase.from('bookmarks').select('question_id'))) as { question_id: string }[]).map((r) => r.question_id)
        : missed((await run(supabase.from('practice_log').select('question_id,awarded,marks').order('created_at', { ascending: false }).limit(1000))) as { question_id: string; awarded: number; marks: number }[])
      const wanted = new Set(rows)
      found = found.filter((q) => wanted.has(q.id))
    }
    if (!found.length) { say(source === 'saved' ? 'No saved questions match these choices.' : source === 'missed' ? 'Nothing to redo for these choices.' : 'No questions match. Try more topics or another difficulty.', true); return }
    const questions = shuffle(found).slice(0, count)
    const variants = await getVariants(questions.map((q) => q.id))
    start({ questions, variants: vary ? shuffle(variants) : variants.map((v) => ({ ...v, position: -1 })) })
  })
  return (
    <form className="stack" style={{ gap: '1.5rem' }} onSubmit={(e) => { e.preventDefault(); void begin() }}>
      <div className="filters">
        <Field label="Subject"><select value={family} onChange={(e) => change((p) => { p.set('family', e.target.value); p.delete('topic') })}>{families.map((f) => <option key={f}>{f}</option>)}</select></Field>
        <Field label="Level"><select value={level} onChange={(e) => change((p) => { if (e.target.value) p.set('level', e.target.value); else p.delete('level') })}><option value="">Any level</option><option value="igcse">IGCSE</option><option value="as-a">AS and A Level</option></select></Field>
        <Field label="Questions"><select value={count} onChange={(e) => setCount(Number(e.target.value))}>{[5, 10, 15, 20, 30].map((n) => <option key={n}>{n}</option>)}</select></Field>
        <Field label="Choose from"><select value={source} onChange={(e) => setSource(e.target.value as Source)}><option value="all">All questions</option><option value="missed">Ones I got wrong</option><option value="saved">Saved questions</option></select></Field>
      </div>
      <fieldset className="stack tight" style={{ border: 0, padding: 0, margin: 0 }}>
        <legend className="label" style={{ marginBottom: '0.5rem' }}>Topics <span className="muted">(all, unless you pick some)</span></legend>
        <div className="chips">{topics.filter((t) => t.family === family && counts[level ? `${t.id}:${level}` : t.id]).map((t) => (
          <button type="button" className="chip" key={t.id} aria-pressed={chosen.includes(t.id)} onClick={() => change((p) => {
            const next = chosen.includes(t.id) ? chosen.filter((x) => x !== t.id) : [...chosen, t.id]
            p.delete('topic'); next.forEach((x) => p.append('topic', x)); p.set('family', family)
          })}>{t.name}</button>))}</div>
      </fieldset>
      <div className="stack tight"><span className="label">Difficulty</span>
        <div className="chips">{difficulties.map(([n, text]) => <button type="button" key={n} className="chip" aria-pressed={difficulty.includes(n)} onClick={() => setDifficulty((d) => d.includes(n) ? d.filter((x) => x !== n) : [...d, n])}>{text}</button>)}</div></div>
      <label className="check"><input type="checkbox" checked={vary} onChange={(e) => setVary(e.target.checked)} /><span>Change the wording and numbers, so I can't just remember answers</span></label>
      <div><button className="btn primary" disabled={busy}>{busy ? 'Getting questions…' : 'Start'}</button></div>
    </form>
  )
}
/** Questions whose latest try lost marks. */
function missed(rows: { question_id: string; awarded: number; marks: number }[]) {
  const seen = new Set<string>(); const out: string[] = []
  for (const r of rows) { if (seen.has(r.question_id)) continue; seen.add(r.question_id); if (Number(r.awarded) < r.marks) out.push(r.question_id) }
  return out
}

function Runner({ questions, variants, topics, leave }: { questions: Question[]; variants: Variant[]; topics: Topic[]; leave: () => void }) {
  const [at, setAt] = useState(0)
  const [results, setResults] = useState<Record<number, { awarded: number; marks: number }>>({})
  const q = questions[at]
  const won = Object.values(results).reduce((n, r) => n + r.awarded, 0)
  const marks = Object.values(results).reduce((n, r) => n + r.marks, 0)
  if (!q) return (
    <div className="page">
      <Head title={marks ? `${won} of ${marks} marks` : 'Set finished'}>{Object.keys(results).length ? `You answered ${plural(Object.keys(results).length, 'question')}.` : 'You skipped every question.'}</Head>
      <ul className="list">{questions.map((x, i) => <li className="line" key={x.id}><span className="code">{i + 1}</span><span className="grow">{topics.find((t) => t.id === x.topic_id)?.name ?? x.family}</span>{results[i] ? <span className={`tag num ${results[i].awarded >= results[i].marks ? 'good' : 'bad'}`}>{results[i].awarded}/{results[i].marks}</span> : <span className="tag">Skipped</span>}</li>)}</ul>
      <div className="row"><button className="btn primary" onClick={leave}>New set</button></div>
    </div>
  )
  return (
    <div className="page">
      <div className="stack tight">
        <div className="row between"><h1 style={{ fontSize: '1.3rem' }}>{topics.find((t) => t.id === q.topic_id)?.name ?? q.family}</h1><div className="row"><span className="num muted">{at + 1} of {questions.length}</span><button className="btn quiet" onClick={leave}>End set</button></div></div>
        <div className="bar" role="progressbar" aria-label="Progress" aria-valuemin={0} aria-valuemax={questions.length} aria-valuenow={at}><i style={{ width: `${(at / questions.length) * 100}%` }} /></div>
      </div>
      <One key={`${q.id}-${at}`} question={q} variants={variants.filter((v) => v.question_id === q.id)} no={at + 1}
        saved={(r) => setResults((x) => (x[at] ? x : { ...x, [at]: r }))} next={() => { setAt(at + 1); window.scrollTo(0, 0) }} />
    </div>
  )
}

function One({ question, variants, no, saved, next }: { question: Question; variants: Variant[]; no: number; saved: (r: { awarded: number; marks: number }) => void; next: () => void }) {
  // Shuffled once. This component is remade for each question, so the wording must not change while it is open.
  const [versions] = useState<Body[]>(() => {
    const base: Body = question
    // Position -1 means the person asked for original wording first.
    return variants.length && variants[0].position !== -1 ? shuffle([base, ...variants]) : [base, ...variants]
  })
  const [v, setV] = useState(0)
  const [value, setValue] = useState('')
  const [shown, setShown] = useState(false)
  const [ticks, setTicks] = useState<boolean[]>([])
  const [awarded, setAwarded] = useState<number | null>(null)
  const [steps, setSteps] = useState(false)
  const [kept, setKept] = useState<boolean | null>(null)
  const [ref, setRef] = useState<{ book: string; pages: string } | null>(null)
  const [busy, act] = useBusy()
  const body = versions[v]

  useEffect(() => {
    let live = true
    void supabase.from('bookmarks').select('question_id').eq('question_id', question.id).then(({ data }) => { if (live) setKept(!!data?.length) })
    if (question.topic_id) void supabase.from('book_refs').select('book,pages').eq('topic_id', question.topic_id).limit(1).then(({ data }) => { if (live) setRef((data?.[0] as never) ?? null) })
    return () => { live = false }
  }, [question])

  const log = (n: number) => act(async () => {
    setAwarded(n); saved({ awarded: n, marks: question.marks })
    await run(supabase.from('practice_log').insert({ question_id: question.id, topic_id: question.topic_id, family: question.family, awarded: n, marks: question.marks }))
  })
  const check = () => {
    setShown(true)
    if (question.type === 'written') setTicks(body.mark_scheme.map(() => false))
    else void log(isRight(question.type, body.answer, value) ? question.marks : 0)
  }
  const again = () => { setV((v + 1) % versions.length); setValue(''); setShown(false); setAwarded(null); setSteps(false); window.scrollTo(0, 0) }
  const ticked = Math.min(question.marks, body.mark_scheme.reduce((n, p, i) => n + (ticks[i] ? p.marks : 0), 0))
  return (
    <>
      <article className="paper">
        <PaperQuestion no={no} marks={question.marks} awarded={awarded}>
          <Rich text={body.stem} />
          {question.type === 'mcq' && shown
            ? <Options options={body.options ?? []} chosen={value} right={String(body.answer.value)} locked />
            : <AnswerBox type={question.type} options={body.options} value={value} onChange={setValue} unit={body.answer.unit} locked={shown} />}
        </PaperQuestion>
      </article>
      {!shown && <div className="row"><button className="btn primary" disabled={question.type !== 'written' && !value.trim()} onClick={check}>{question.type === 'written' ? 'Show mark scheme' : 'Check answer'}</button><button className="btn quiet" onClick={next}>Skip</button></div>}
      {shown && (
        <div className="stack">
          {question.type !== 'written' && awarded !== null && <p className={`notice ${awarded ? 'good' : 'bad'}`} role="status">{awarded ? 'Correct.' : question.type === 'mcq' ? `The answer is ${body.answer.value}.` : 'Not this time. Compare your working with the steps.'}</p>}
          <section className="panel stack">
            <h2>Mark scheme</h2>
            {question.type === 'written' && awarded === null ? <>
              <p className="muted">Tick each point your answer makes.</p>
              <div className="scheme">{body.mark_scheme.map((p, i) => <label key={i}><input type="checkbox" checked={ticks[i] ?? false} onChange={(e) => setTicks((t) => t.map((x, j) => (j === i ? e.target.checked : x)))} style={{ marginTop: '0.3rem' }} /><Rich text={p.text} /><b className="num">[{p.marks}]</b></label>)}</div>
              {showAnswer('written', body.answer) && <details><summary className="label" style={{ cursor: 'pointer' }}>Model answer</summary><div style={{ fontFamily: 'var(--paper)', marginTop: '0.5rem' }}><Rich text={body.answer.model!} /></div></details>}
              <div><button className="btn primary" disabled={busy} onClick={() => log(ticked)}>Save {ticked} of {question.marks}</button></div>
            </> : <Scheme type={question.type} answer={body.answer} points={body.mark_scheme} />}
          </section>
          {body.steps.length > 0 && (steps
            ? <section className="panel stack"><h2>Step by step</h2><Steps steps={body.steps} /></section>
            : <div><button className="btn" onClick={() => setSteps(true)}>Show the steps</button></div>)}
          {(ref || question.book_ref) && <p className="row muted"><BookMarked size={18} aria-hidden />{ref ? `${ref.book}${ref.pages ? `, p. ${ref.pages}` : ''}` : question.book_ref}</p>}
          <div className="row actions">
            <button className="btn primary" onClick={next}>Next question</button>
            {versions.length > 1 && <button className="btn" onClick={again}><RefreshCw size={18} aria-hidden />Ask it another way</button>}
            <button className="btn quiet" aria-pressed={!!kept} disabled={kept === null || busy} onClick={() => act(async () => {
              if (kept) await run(supabase.from('bookmarks').delete().eq('question_id', question.id)); else await run(supabase.from('bookmarks').insert({ question_id: question.id }))
              setKept(!kept)
            })}><Bookmark size={18} fill={kept ? 'currentColor' : 'none'} aria-hidden />{kept ? 'Saved' : 'Save'}</button>
          </div>
        </div>
      )}
    </>
  )
}
