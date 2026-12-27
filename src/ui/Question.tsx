import type { ReactNode } from 'react'
import type { Answer, Point, QType } from '../lib/types'
import { Rich } from './bits'

export const letters = 'ABCDEFGH'

/** One numbered question laid out like an exam paper, with its marks in the margin. */
export function PaperQuestion({ no, marks, awarded, children }: { no: number | string; marks: number; awarded?: number | null; children: ReactNode }) {
  const state = awarded == null ? '' : awarded >= marks ? 'won' : awarded < marks ? 'lost' : ''
  return (
    <section className="q" aria-label={`Question ${no}`}>
      <div className="no">{no}</div>
      <div className="body">{children}</div>
      <div className={`marks num ${state}`} aria-label={awarded == null ? `${marks} marks` : `${awarded} of ${marks} marks`}>{awarded == null ? `[${marks}]` : `${awarded}/${marks}`}</div>
    </section>
  )
}
export function Options({ options, chosen, right, onChoose, locked }: { options: string[]; chosen?: string; right?: string; onChoose?: (letter: string) => void; locked?: boolean }) {
  return (
    <div className="opts">
      {options.map((text, i) => {
        const letter = letters[i]
        const mark = right ? (letter === right ? 'right' : letter === chosen ? 'wrong' : '') : ''
        return onChoose || chosen
          ? <button key={letter} type="button" className={`opt ${mark}`} aria-pressed={chosen === letter} disabled={locked || !onChoose} onClick={() => onChoose?.(letter)}><b>{letter}</b><Rich text={text} />{mark && <span className="sr">{mark === 'right' ? 'Correct answer' : 'Your answer, not correct'}</span>}</button>
          : <div key={letter} className={`opt ${mark}`}><b>{letter}</b><Rich text={text} /></div>
      })}
    </div>
  )
}
export function AnswerBox({ type, options, value, onChange, unit, locked }: { type: QType; options: string[] | null; value: string; onChange: (v: string) => void; unit?: string; locked?: boolean }) {
  if (type === 'mcq') return <Options options={options ?? []} chosen={value} onChoose={onChange} locked={locked} />
  if (type === 'numeric') return (
    <label className="row"><span className="label">Answer</span>
      <input style={{ maxWidth: '13rem' }} value={value} disabled={locked} onChange={(e) => onChange(e.target.value)} autoComplete="off" autoCapitalize="off" spellCheck={false} />
      {unit && <Rich text={unit} />}
    </label>
  )
  return <label><span className="sr">Your answer</span><textarea className="ruled" value={value} disabled={locked} onChange={(e) => onChange(e.target.value)} placeholder="Write your answer" /></label>
}
export const showAnswer = (type: QType, a: Answer) =>
  type === 'mcq' ? String(a.value ?? '') : type === 'numeric' ? (a.show ?? `${a.value ?? ''}${a.unit ? ` ${a.unit}` : ''}`) : (a.model ?? '')

export function Scheme({ type, answer, points }: { type: QType; answer: Answer; points: Point[] }) {
  const shown = showAnswer(type, answer)
  return (
    <div className="stack tight">
      {shown && <div className="row" style={{ alignItems: 'baseline' }}><span className="label">{type === 'written' ? 'Model answer' : 'Answer'}</span><div className="grow" style={{ fontFamily: 'var(--paper)', fontSize: '1.08rem' }}><Rich text={shown} /></div></div>}
      {points.length > 0 && <ul className="scheme">{points.map((p, i) => <li key={i}><Rich text={p.text} /><b className="num">[{p.marks}]</b></li>)}</ul>}
    </div>
  )
}
export const Steps = ({ steps }: { steps: string[] }) => <ol className="steps">{steps.map((s, i) => <li key={i}><Rich text={s} /></li>)}</ol>
