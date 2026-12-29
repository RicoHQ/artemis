import { run, supabase } from './supabase'
import type { Paper } from './types'

/** Copies a ready-made paper into the person's own exams, or finds the copy they already have. */
export async function copyPaper(paper: Paper, uid: string): Promise<string> {
  const old = (await run(supabase.from('exams').select('id').eq('owner_id', uid).eq('title', paper.title).eq('family', paper.family).eq('level', paper.levels[0]).limit(1))) as { id: string }[]
  if (old.length) return old[0].id
  const { id } = (await run(supabase.from('exams').insert({
    title: paper.title, family: paper.family, level: paper.levels[0], duration_min: paper.duration_min, instructions: paper.instructions, boundaries: paper.boundaries,
  }).select('id').single())) as { id: string }
  try {
    const rows = paper.items.map((d, i) => ({ id: crypto.randomUUID(), d, position: i + 1 }))
    await run(supabase.from('exam_items').insert(rows.map((r) => ({ id: r.id, exam_id: id, position: r.position, type: r.d.type, marks: r.d.marks, stem: r.d.stem, options: r.d.options }))))
    await run(supabase.from('exam_keys').insert(rows.map((r) => ({ item_id: r.id, answer: r.d.answer, mark_scheme: r.d.mark_scheme, steps: r.d.steps, question_id: r.d.question_id }))))
  } catch (e) { await supabase.from('exams').delete().eq('id', id); throw e }
  return id
}
