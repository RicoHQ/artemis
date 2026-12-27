import { ArrowDown, ArrowUp, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { findQuestions, getTopics, getVariants, useLoad } from '../lib/data'
import { run, supabase } from '../lib/supabase'
import type { Body, Exam, ExamItem, ExamKey, QType, Question, Topic } from '../lib/types'
import { parseNumber, plural, presets, shuffle } from '../lib/util'
import { Empty, Field, Head, Loaded, Modal, Rich, useBusy, useTalk } from '../ui/bits'
import { letters, Options, PaperQuestion, Scheme } from '../ui/Question'
import { difficulties } from './Practice'

interface Draft extends Body { key: string; question_id: string | null; type: QType; marks: number; topic_id: string | null }

export default function Maker() {
  const { id } = useParams()
  const state = useLoad(async () => {
    const topics = await getTopics()
    if (!id) return { topics, exam: null, items: [] as Draft[] }
    const exam = (await run(supabase.from('exams').select('*').eq('id', id).maybeSingle())) as Exam | null
    const items = (await run(supabase.from('exam_items').select('*').eq('exam_id', id).order('position'))) as ExamItem[]
    const keys = items.length ? (await run(supabase.from('exam_keys').select('*').in('item_id', items.map((i) => i.id)))) as ExamKey[] : []
    const used = (await run(supabase.from('attempts').select('id').eq('exam_id', id).limit(1))) as unknown[]
    const set = (await run(supabase.from('assignments').select('id').eq('exam_id', id).limit(1))) as unknown[]
    return {
      topics, exam: exam && { ...exam, locked: used.length + set.length > 0 },
      items: items.map((i): Draft => { const k = keys.find((x) => x.item_id === i.id)!; return { key: i.id, question_id: k.question_id, type: i.type, marks: i.marks, stem: i.stem, options: i.options, answer: k.answer, mark_scheme: k.mark_scheme, steps: k.steps, topic_id: null } }),
    }
  }, [id])
  return <Loaded state={state}>{(d) => id && !d.exam ? <Empty title="Exam not found" /> : <Form key={id ?? 'new'} topics={d.topics} exam={d.exam} start={d.items} />}</Loaded>
}

function Form({ topics, exam, start }: { topics: Topic[]; exam: (Exam & { locked?: boolean }) | null; start: Draft[] }) {
  const uid = useAuth().session!.user.id
  const go = useNavigate()
  const families = [...new Set(topics.map((t) => t.family))].sort()
  const [title, setTitle] = useState(exam?.title ?? '')
  const [family, setFamily] = useState(exam?.family ?? families[0] ?? 'Mathematics')
  const [level, setLevel] = useState(exam?.level ?? 'igcse')
  const [minutes, setMinutes] = useState(exam?.duration_min ?? 45)
  const [instructions, setInstructions] = useState(exam?.instructions ?? 'Answer all questions. Show your working.')
  const [scale, setScale] = useState(exam ? Object.entries(presets).find(([, b]) => JSON.stringify(b) === JSON.stringify(exam.boundaries))?.[0] ?? '' : 'A* to G')
  const [chosen, setChosen] = useState<string[]>([])
  const [difficulty, setDifficulty] = useState<number[]>([])
  const [target, setTarget] = useState(30)
  const [items, setItems] = useState<Draft[]>(start)
  const [writing, setWriting] = useState(false)
  const [busy, act] = useBusy()
  const { say, ask } = useTalk()
  const total = items.reduce((n, i) => n + i.marks, 0)
  const toDraft = (q: Question, b: Body): Draft => ({ key: crypto.randomUUID(), question_id: q.id, type: q.type, marks: q.marks, topic_id: q.topic_id, stem: b.stem, options: b.options, answer: b.answer, mark_scheme: b.mark_scheme, steps: b.steps })

  const fill = () => act(async () => {
    const found = shuffle(await findQuestions({ family, topics: chosen, level, difficulty })).filter((q) => !items.some((i) => i.question_id === q.id))
    if (!found.length) { say('No more questions match. Try more topics, or write your own.', true); return }
    // Take topics in turn so one topic cannot fill the paper, and never go over the target.
    const queues = new Map<string, Question[]>()
    for (const q of found) queues.set(q.topic_id ?? '', [...(queues.get(q.topic_id ?? '') ?? []), q])
    const picked: Question[] = []; let sum = total
    for (let moved = true; moved && sum < target;) {
      moved = false
      for (const queue of queues.values()) {
        const i = queue.findIndex((q) => sum + q.marks <= target)
        if (i < 0) continue
        const [q] = queue.splice(i, 1); picked.push(q); sum += q.marks; moved = true
      }
    }
    if (!picked.length) { say('The paper is already at your mark total.', true); return }
    const variants = await getVariants(picked.map((q) => q.id))
    const order: Record<QType, number> = { mcq: 0, numeric: 1, written: 2 }
    setItems([...items, ...picked.sort((a, b) => order[a.type] - order[b.type] || a.difficulty - b.difficulty).map((q) => toDraft(q, shuffle<Body>([q, ...variants.filter((v) => v.question_id === q.id)])[0]))])
    if (sum < target) say(`Reached ${sum} of ${target} marks with the questions available.`)
  })
  const vary = (i: number) => act(async () => {
    const d = items[i]
    if (!d.question_id) return
    const [base, variants] = await Promise.all([run(supabase.from('questions').select('*').eq('id', d.question_id).maybeSingle()) as Promise<Question | null>, getVariants([d.question_id])])
    const others = [base, ...variants].filter((b): b is Question => !!b && b.stem !== d.stem)
    if (!others.length) { say('This question has no other versions.', true); return }
    const b = shuffle<Body>(others)[0]
    setItems(items.map((x, j) => (j === i ? { ...x, stem: b.stem, options: b.options, answer: b.answer, mark_scheme: b.mark_scheme, steps: b.steps } : x)))
  })
  const move = (i: number, by: number) => { const n = [...items]; [n[i], n[i + by]] = [n[i + by], n[i]]; setItems(n) }
  const save = () => act(async () => {
    if (!title.trim()) { say('Give the exam a title.', true); return }
    if (!items.length) { say('Add at least one question.', true); return }
    const details = { title: title.trim(), family, level, duration_min: Math.min(600, Math.max(1, Math.round(minutes) || 45)), instructions: instructions.trim(), boundaries: presets[scale] ?? [] }
    let examId = exam?.id
    if (examId) await run(supabase.from('exams').update(details).eq('id', examId))
    else examId = ((await run(supabase.from('exams').insert(details).select('id').single())) as { id: string }).id
    if (!exam?.locked) {
      const rows = items.map((d, i) => ({ id: crypto.randomUUID(), d, position: i + 1 }))
      try {
        const old = exam ? (await run(supabase.from('exam_items').select('id').eq('exam_id', examId))) as { id: string }[] : []
        await run(supabase.from('exam_items').insert(rows.map(({ id, d, position }) => ({ id, exam_id: examId, position, type: d.type, marks: d.marks, stem: d.stem, options: d.options }))))
        await run(supabase.from('exam_keys').insert(rows.map(({ id, d }) => ({ item_id: id, answer: d.answer, mark_scheme: d.mark_scheme, steps: d.steps, question_id: d.question_id }))))
        if (old.length) await run(supabase.from('exam_items').delete().in('id', old.map((o) => o.id)))
      } catch (e) { if (!exam) await supabase.from('exams').delete().eq('id', examId).eq('owner_id', uid); throw e }
    }
    say('Exam saved'); go(`/exams/${examId}`, { replace: true })
  })
  return (
    <div className="page">
      <Head title={exam ? 'Edit exam' : 'Make an exam'} actions={<button className="btn primary" disabled={busy} onClick={save}>Save exam</button>} />
      {exam?.locked && <p className="notice">Someone has already been given this exam, so its questions are locked. You can still change the title, time, instructions and grades.</p>}
      <section className="stack">
        <Field label="Title"><input maxLength={160} value={title} placeholder="Forces and motion test" onChange={(e) => setTitle(e.target.value)} /></Field>
        <div className="filters">
          <Field label="Subject"><select value={family} disabled={items.length > 0} onChange={(e) => { setFamily(e.target.value); setChosen([]) }}>{(families.includes(family) ? families : [family, ...families]).map((f) => <option key={f}>{f}</option>)}</select></Field>
          <Field label="Level"><select value={level} onChange={(e) => setLevel(e.target.value)}><option value="igcse">IGCSE</option><option value="as-a">AS and A Level</option></select></Field>
          <Field label="Time in minutes"><input type="number" min={1} max={600} value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} /></Field>
          <Field label="Grades"><select value={scale} onChange={(e) => setScale(e.target.value)}>{Object.keys(presets).map((k) => <option key={k}>{k}</option>)}<option value="">No grades</option></select></Field>
        </div>
        <Field label="Instructions"><textarea style={{ minHeight: '4.5rem' }} value={instructions} onChange={(e) => setInstructions(e.target.value)} /></Field>
      </section>
      {!exam?.locked && (
        <section className="panel stack">
          <h2>Add questions</h2>
          <div className="chips">{topics.filter((t) => t.family === family).map((t) => <button key={t.id} type="button" className="chip" aria-pressed={chosen.includes(t.id)} onClick={() => setChosen((c) => c.includes(t.id) ? c.filter((x) => x !== t.id) : [...c, t.id])}>{t.name}</button>)}</div>
          <div className="row"><div className="chips">{difficulties.map(([n, text]) => <button key={n} type="button" className="chip" aria-pressed={difficulty.includes(n)} onClick={() => setDifficulty((d) => d.includes(n) ? d.filter((x) => x !== n) : [...d, n])}>{text}</button>)}</div></div>
          <div className="row" style={{ alignItems: 'end' }}>
            <div style={{ width: '9rem' }}><Field label="Total marks"><input type="number" min={1} max={200} value={target} onChange={(e) => setTarget(Number(e.target.value))} /></Field></div>
            <button className="btn primary" disabled={busy || total >= target} onClick={fill}>{items.length ? 'Fill to total' : 'Pick questions for me'}</button>
            <button className="btn" onClick={() => setWriting(true)}><Plus size={18} aria-hidden />Write my own</button>
          </div>
        </section>
      )}
      <section className="stack">
        <div className="row between"><h2>{items.length ? `${plural(items.length, 'question')}, ${plural(total, 'mark')}` : 'Questions'}</h2>{items.length > 0 && !exam?.locked && <button className="btn quiet danger" onClick={async () => { if (await ask({ title: 'Remove every question?', text: 'The title and settings stay.', action: 'Remove all' })) setItems([]) }}>Remove all</button>}</div>
        {items.length === 0 ? <div className="panel"><Empty title="No questions yet"><p>Choose topics and a mark total above.</p></Empty></div>
          : <div className="paper">{items.map((d, i) => (
            <PaperQuestion key={d.key} no={i + 1} marks={d.marks}>
              <Rich text={d.stem} />
              {d.type === 'mcq' && <Options options={d.options ?? []} />}
              <details style={{ fontFamily: 'var(--ui)', fontSize: '1rem' }}><summary style={{ cursor: 'pointer' }}>Mark scheme</summary><div style={{ paddingTop: '0.75rem' }}><Scheme type={d.type} answer={d.answer} points={d.mark_scheme} /></div></details>
              {!exam?.locked && <div className="row" style={{ fontFamily: 'var(--ui)', fontSize: '1rem', gap: '0.2rem' }}>
                <button className="btn quiet icon" aria-label={`Move question ${i + 1} up`} disabled={!i} onClick={() => move(i, -1)}><ArrowUp size={19} /></button>
                <button className="btn quiet icon" aria-label={`Move question ${i + 1} down`} disabled={i === items.length - 1} onClick={() => move(i, 1)}><ArrowDown size={19} /></button>
                {d.question_id && <button className="btn quiet" disabled={busy} onClick={() => vary(i)}><RefreshCw size={18} aria-hidden />Another version</button>}
                <button className="btn quiet icon danger" aria-label={`Remove question ${i + 1}`} onClick={() => setItems(items.filter((_, j) => j !== i))}><Trash2 size={19} /></button>
              </div>}
            </PaperQuestion>))}
          </div>}
      </section>
      <Modal open={writing} onClose={() => setWriting(false)} title="Write a question"><Write topics={topics.filter((t) => t.family === family)} family={family} level={level} add={(d) => { setItems([...items, d]); setWriting(false) }} /></Modal>
    </div>
  )
}

function Write({ topics, family, level, add }: { topics: Topic[]; family: string; level: string; add: (d: Draft) => void }) {
  const uid = useAuth().session!.user.id
  const [type, setType] = useState<QType>('written')
  const [stem, setStem] = useState('')
  const [topic, setTopic] = useState(topics[0]?.id ?? '')
  const [options, setOptions] = useState(['', '', '', ''])
  const [right, setRight] = useState('A')
  const [number, setNumber] = useState('')
  const [tolerance, setTolerance] = useState('0')
  const [unit, setUnit] = useState('')
  const [points, setPoints] = useState([{ text: '', marks: 1 }])
  const [keep, setKeep] = useState(true)
  const [busy, act] = useBusy()
  const { say } = useTalk()
  const marks = type === 'mcq' ? 1 : points.reduce((n, p) => n + (p.text.trim() ? p.marks : 0), 0)
  return (
    <form className="stack" onSubmit={(e) => { e.preventDefault(); void act(async () => {
      const value = parseNumber(number)
      if (type === 'numeric' && value === null) { say('Enter the correct answer as a number.', true); return }
      if (marks < 1 || marks > 40) { say('Add at least one mark scheme point. A question can have up to 40 marks.', true); return }
      const body: Body = {
        stem: stem.trim(), options: type === 'mcq' ? options.map((o) => o.trim()) : null, steps: [],
        answer: type === 'mcq' ? { value: right } : type === 'numeric' ? { value: value!, tolerance: Math.abs(Number(tolerance)) || 0, unit: unit.trim() || undefined } : {},
        mark_scheme: type === 'mcq' ? [] : points.filter((p) => p.text.trim()).map((p) => ({ text: p.text.trim(), marks: p.marks })),
      }
      let question_id: string | null = null
      if (keep) question_id = ((await run(supabase.from('questions').insert({ ...body, family, topic_id: topic || null, levels: [level], type, marks, difficulty: 2, owner_id: uid }).select('id').single())) as { id: string }).id
      add({ ...body, key: crypto.randomUUID(), question_id, type, marks, topic_id: topic || null })
    }) }}>
      <div className="filters">
        <Field label="Type"><select value={type} onChange={(e) => setType(e.target.value as QType)}><option value="written">Written answer</option><option value="numeric">Number</option><option value="mcq">Multiple choice</option></select></Field>
        {topics.length > 0 && <Field label="Topic"><select value={topic} onChange={(e) => setTopic(e.target.value)}>{topics.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></Field>}
      </div>
      <Field label="Question" hint="Put maths between dollar signs, such as $x^2 + 3$."><textarea required maxLength={6000} value={stem} onChange={(e) => setStem(e.target.value)} /></Field>
      {type === 'mcq' && <div className="stack tight"><span className="label">Options. Select the correct one.</span>{options.map((o, i) => <div className="row" key={i} style={{ flexWrap: 'nowrap' }}><input type="radio" name="right" aria-label={`${letters[i]} is correct`} checked={right === letters[i]} onChange={() => setRight(letters[i])} /><input required aria-label={`Option ${letters[i]}`} value={o} onChange={(e) => setOptions(options.map((x, j) => (j === i ? e.target.value : x)))} /></div>)}</div>}
      {type === 'numeric' && <div className="filters"><Field label="Correct answer"><input required value={number} onChange={(e) => setNumber(e.target.value)} /></Field><Field label="Allow plus or minus"><input inputMode="decimal" value={tolerance} onChange={(e) => setTolerance(e.target.value)} /></Field><Field label="Unit"><input value={unit} onChange={(e) => setUnit(e.target.value)} /></Field></div>}
      {type !== 'mcq' && <div className="stack tight"><span className="label">Mark scheme</span>{points.map((p, i) => <div className="row" key={i} style={{ flexWrap: 'nowrap' }}><input className="grow" aria-label={`Point ${i + 1}`} value={p.text} onChange={(e) => setPoints(points.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))} /><input style={{ width: '4.5rem' }} type="number" min={1} max={20} aria-label={`Marks for point ${i + 1}`} value={p.marks} onChange={(e) => setPoints(points.map((x, j) => (j === i ? { ...x, marks: Math.min(20, Math.max(1, Math.round(Number(e.target.value)) || 1)) } : x)))} /></div>)}<div><button type="button" className="btn quiet" onClick={() => setPoints([...points, { text: '', marks: 1 }])}><Plus size={18} aria-hidden />Add a point</button></div></div>}
      <label className="check"><input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} /><span>Keep it in my own question bank</span></label>
      <div className="row" style={{ justifyContent: 'flex-end' }}><span className="muted grow">{plural(marks, 'mark')}</span><button className="btn primary" disabled={busy}>Add question</button></div>
    </form>
  )
}
