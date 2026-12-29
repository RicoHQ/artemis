import { Download } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useAuth } from '../lib/auth'
import { useLoad } from '../lib/data'
import { downloadPdf } from '../lib/download'
import { copyPaper } from '../lib/papers'
import { run, supabase } from '../lib/supabase'
import type { Paper } from '../lib/types'
import { levelsName, plural } from '../lib/util'
import { Empty, Head, Loaded, Segments, useBusy, useTalk } from '../ui/bits'
import { PaperView, views, type View } from '../ui/PaperView'

export default function PaperPage() {
  const { id = '' } = useParams()
  const { session, isTeacher } = useAuth()
  const go = useNavigate()
  const [view, setView] = useState<View>('paper')
  const [busy, act] = useBusy()
  const { say } = useTalk()
  // Copying takes a moment. If the person has moved on by then, leave them where they are.
  const here = useRef(true)
  useEffect(() => { here.current = true; return () => { here.current = false } }, [])
  const state = useLoad(async () => (await run(supabase.from('papers').select('*').eq('id', id).maybeSingle())) as Paper | null, [id])
  return (
    <Loaded state={state}>{(p) => {
      if (!p) return <Empty title="Paper not found"><Link className="btn" to="/papers">See all papers</Link></Empty>
      const pdf = (mode: View) => act(() => downloadPdf({ ...p, subtitle: levelsName(p.levels) }, mode))
      const copy = (then: (exam: string) => void) => act(async () => { const e = await copyPaper(p, session!.user.id); if (here.current) then(e) })
      return (
        <div className="page">
          <Head title={p.title}>{levelsName(p.levels)}, {plural(p.total_marks, 'mark')}, {p.duration_min} minutes. Covers {p.topics.join(', ').toLowerCase()}.</Head>
          <div className="row actions">
            <button className="btn primary" disabled={busy} onClick={() => copy((e) => go(`/sit/${e}`))}>Sit this paper</button>
            <button className="btn" disabled={busy} onClick={() => pdf('paper')}><Download size={18} aria-hidden />Question paper PDF</button>
            <button className="btn" disabled={busy} onClick={() => pdf('scheme')}><Download size={18} aria-hidden />Mark scheme PDF</button>
            <button className="btn quiet" disabled={busy} onClick={() => copy((e) => { say('Copied to My exams'); go(`/exams/${e}`) })}>{isTeacher ? 'Copy to edit or set for a class' : 'Copy to My exams'}</button>
          </div>
          <Segments label="Show" value={view} onChange={setView} options={views} />
          <PaperView items={p.items} view={view} />
        </div>
      )
    }}</Loaded>
  )
}
