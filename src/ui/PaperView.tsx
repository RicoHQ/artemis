import type { Body, QType } from '../lib/types'
import { Rich } from './bits'
import { Options, PaperQuestion, Scheme, Steps } from './Question'

export type View = 'paper' | 'scheme'
export const views = [['paper', 'Question paper'], ['scheme', 'Mark scheme']] as const
/** A whole paper on screen, or its mark scheme with worked steps. */
export function PaperView({ items, view }: { items: (Body & { type: QType; marks: number })[]; view: View }) {
  return (
    <div className="paper">{items.map((i, n) => (
      <PaperQuestion key={n} no={n + 1} marks={i.marks}>
        <Rich text={i.stem} />
        {view === 'paper'
          ? i.type === 'mcq' ? <Options options={i.options ?? []} /> : <div className="lines" aria-hidden>{Array.from({ length: i.type === 'numeric' ? Math.min(6, i.marks + 2) : Math.min(24, i.marks * 2) }, (_, k) => <i key={k} />)}</div>
          : <div style={{ fontFamily: 'var(--ui)', fontSize: '1rem', borderTop: '1px solid var(--line)', paddingTop: '1rem' }} className="stack">
            <Scheme type={i.type} answer={i.answer} points={i.mark_scheme} />
            {i.steps.length > 0 && <details><summary style={{ cursor: 'pointer' }}>Step by step</summary><div style={{ paddingTop: '0.75rem' }}><Steps steps={i.steps} /></div></details>}
          </div>}
      </PaperQuestion>))}
    </div>
  )
}
