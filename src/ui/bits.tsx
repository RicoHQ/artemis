import katex from 'katex'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'

/** The Artemis mark: an arrowhead that is also an A. */
export const Logo = ({ size = 26 }: { size?: number }) => <svg viewBox="0 0 44 44" width={size} height={size} aria-hidden style={{ flex: 'none' }}><path d="M22 0 44 44H31.5L22 23.5 12.5 44H0Z" fill="currentColor" /></svg>

/** Five tally marks, like the ones used to count on paper. More are inked in as a topic gets stronger. */
export function Tally({ level, label }: { level: number; label?: string }) {
  const n = level <= 0 ? 0 : Math.max(1, Math.round(Math.min(1, level) * 5))
  return (
    <svg viewBox="0 0 40 28" width="40" height="28" style={{ flex: 'none' }} role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true} strokeWidth="3" strokeLinecap="round">
      {n < 5 && <line x1="3" x2="37" y1="22" y2="6" stroke="var(--line)" />}
      {[0, 1, 2, 3].map((i) => <line key={i} x1={8 + i * 8} x2={8 + i * 8} y1="3" y2="25" stroke={i < n ? 'var(--accent)' : 'var(--line)'} />)}
      {n === 5 && <line x1="3" x2="37" y1="22" y2="6" stroke="var(--accent)" />}
    </svg>
  )
}

function math(source: string, block: boolean) {
  return katex.renderToString(source, { displayMode: block, throwOnError: false, output: 'htmlAndMathml', trust: false, strict: 'ignore' })
}
// "\$" is a real dollar sign. It is swapped for a private character while the text is split.
const HIDE = '\uE000'
const show = (s: string, tex = false) => s.replaceAll(HIDE, tex ? '\\$' : '$')
function Inline({ text }: { text: string }) {
  return <>{text.split(/(\$[^$]+\$)/g).map((part, i) =>
    part.startsWith('$') && part.length > 2 ? <span key={i} dangerouslySetInnerHTML={{ __html: math(show(part.slice(1, -1), true), false) }} /> : show(part))}</>
}
/** Question text: $maths$, $$displayed maths$$, ```code``` and blank lines for paragraphs. Never raw HTML. */
export function Rich({ text }: { text: string }) {
  const parts = useMemo(() => text.replaceAll('\\$', HIDE).split(/(```[\s\S]*?```|\$\$[\s\S]+?\$\$)/g), [text])
  return (
    <div className="rich">
      {parts.map((part, i) => {
        if (part.startsWith('```')) return <pre key={i}>{show(part.slice(3, -3)).replace(/^\n|\n$/g, '')}</pre>
        if (part.startsWith('$$')) return <div key={i} dangerouslySetInnerHTML={{ __html: math(show(part.slice(2, -2), true), true) }} />
        return part.split(/\n{2,}/).filter((p) => p.trim()).map((p, j) => <p key={`${i}-${j}`} style={{ whiteSpace: 'pre-line' }}><Inline text={p.trim()} /></p>)
      })}
    </div>
  )
}

export const Spinner = () => <div className="spin" role="status"><span className="sr">Loading</span></div>
export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="empty"><strong>{title}</strong>{children}</div>
}
export function Problem({ text, retry }: { text: string; retry?: () => void }) {
  return <div className="notice bad row between" role="alert"><span>{text}</span>{retry && <button className="btn" onClick={retry}>Try again</button>}</div>
}
export function Loaded<T>({ state, children }: { state: { data?: T; error?: string; loading: boolean; reload: () => void }; children: (data: T) => ReactNode }) {
  if (state.error) return <Problem text={state.error} retry={state.reload} />
  if (state.data === undefined) return <Spinner />
  return <>{children(state.data)}</>
}
export function Head({ title, children, actions }: { title: string; children?: ReactNode; actions?: ReactNode }) {
  useEffect(() => { document.title = `${title} | Artemis` }, [title])
  return <header className="head"><div className="grow" style={{ flexBasis: '18rem' }}><h1>{title}</h1>{children && <p>{children}</p>}</div>{actions && <div className="row no-print">{actions}</div>}</header>
}
export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return <label className="field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>
}
export function Segments<T extends string>({ value, options, onChange, label }: { value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void; label: string }) {
  return <div className="seg" role="group" aria-label={label}>{options.map(([v, text]) => <button key={v} type="button" aria-pressed={v === value} onClick={() => onChange(v)}>{text}</button>)}</div>
}

export function Modal({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (open && !d.open) d.showModal()
    if (!open && d.open) d.close()
  }, [open])
  return (
    <dialog ref={ref} aria-label={title} onCancel={(e) => { e.preventDefault(); onClose() }} onClick={(e) => { if (e.target === ref.current) onClose() }}>
      {open && <div className="stack"><h2>{title}</h2>{children}</div>}
    </dialog>
  )
}

interface Talk { say: (text: string, bad?: boolean) => void; ask: (o: { title: string; text: string; action: string }) => Promise<boolean> }
const TalkContext = createContext<Talk>({ say: () => {}, ask: async () => false })
export const useTalk = () => useContext(TalkContext)
export function TalkProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<{ id: number; text: string; bad?: boolean }[]>([])
  const [question, setQuestion] = useState<{ title: string; text: string; action: string; done: (yes: boolean) => void } | null>(null)
  const next = useRef(0)
  const say = useCallback((text: string, bad?: boolean) => {
    const id = ++next.current
    setToasts((t) => [...t.slice(-2), { id, text, bad }])
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), bad ? 7000 : 4000)
  }, [])
  const ask = useCallback((o: { title: string; text: string; action: string }) => new Promise<boolean>((done) => setQuestion({ ...o, done })), [])
  const close = (yes: boolean) => { question?.done(yes); setQuestion(null) }
  const value = useMemo(() => ({ say, ask }), [say, ask])
  return (
    <TalkContext.Provider value={value}>
      {children}
      <Modal open={!!question} onClose={() => close(false)} title={question?.title ?? ''}>
        <p>{question?.text}</p>
        <div className="row" style={{ justifyContent: 'flex-end' }}>
          <button className="btn" onClick={() => close(false)}>Cancel</button>
          <button className="btn primary" onClick={() => close(true)}>{question?.action}</button>
        </div>
      </Modal>
      <div className="toasts" aria-live="polite">{toasts.map((t) => <div key={t.id} className={`toast ${t.bad ? 'bad' : ''}`}>{t.text}</div>)}</div>
    </TalkContext.Provider>
  )
}
/** Wraps a button action: stops double clicks and reports failures. */
export function useBusy() {
  const [busy, setBusy] = useState(false)
  const { say } = useTalk()
  const lock = useRef(false)
  const act = useCallback(async (fn: () => Promise<unknown>) => {
    if (lock.current) return
    lock.current = true; setBusy(true)
    try { await fn() } catch (e) { say(e instanceof Error ? e.message : String(e), true) } finally { lock.current = false; setBusy(false) }
  }, [say])
  return [busy, act] as const
}
