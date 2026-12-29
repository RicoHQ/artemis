import { BookOpen, FolderLock, GraduationCap, House, NotebookPen, Settings as Gear, Target } from 'lucide-react'
import { Component, lazy, Suspense, useEffect, type ReactNode } from 'react'
import { NavLink, Route, Routes, useLocation } from 'react-router-dom'
import { useAuth } from './lib/auth'
import Gate from './pages/Gate'
import { Empty, Logo, Problem, Spinner, useTalk } from './ui/bits'

const Home = lazy(() => import('./pages/Home'))
const Subjects = lazy(() => import('./pages/Subjects'))
const SubjectPage = lazy(() => import('./pages/Subject'))
const Practice = lazy(() => import('./pages/Practice'))
const Library = lazy(() => import('./pages/Library'))
const Viewer = lazy(() => import('./pages/Viewer'))
const Papers = lazy(() => import('./pages/Papers'))
const PaperPage = lazy(() => import('./pages/PaperPage'))
const Exams = lazy(() => import('./pages/Exams'))
const Maker = lazy(() => import('./pages/Maker'))
const ExamPage = lazy(() => import('./pages/Exam'))
const Classes = lazy(() => import('./pages/Classes'))
const ClassPage = lazy(() => import('./pages/Class'))
const Sit = lazy(() => import('./pages/Sit'))
const Marking = lazy(() => import('./pages/Marking'))
const Settings = lazy(() => import('./pages/Settings'))

const links = [
  ['/', 'Home', House], ['/subjects', 'Subjects', BookOpen], ['/practice', 'Practice', Target],
  ['/papers', 'Papers', NotebookPen], ['/library', 'Library', FolderLock], ['/classes', 'Classes', GraduationCap],
] as const

class Guard extends Component<{ children: ReactNode; at: string }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidUpdate(prev: { at: string }) { if (prev.at !== this.props.at && this.state.failed) this.setState({ failed: false }) }
  render() { return this.state.failed ? <Problem text="This page stopped working. Reload it to carry on. Saved work is safe." retry={() => location.reload()} /> : this.props.children }
}

export default function App() {
  const { ready, session, recovering, problem, isAdmin } = useAuth()
  const { say } = useTalk()
  const { pathname } = useLocation()
  useEffect(() => { window.scrollTo(0, 0) }, [pathname])
  // When a new release ships more content, the owner's next visit loads it for everyone.
  useEffect(() => {
    if (!isAdmin) return
    void import('./lib/pack').then(({ updatePack }) => updatePack(() => say('Adding new papers and questions. Keep this page open.')))
      .then((n) => { if (n) say(`${n} practice papers are ready`) }).catch(() => say('New papers could not be loaded. Try "Load the latest version" in Settings.', true))
  }, [isAdmin, say])
  if (!ready) return <Spinner />
  if (!session || !session.user.email_confirmed_at || recovering) return <Gate />
  return (
    <div className="shell">
      <nav className="nav" aria-label="Main">
        <NavLink to="/" className="brand" aria-label="Artemis home"><Logo /><span>Artemis</span></NavLink>
        {links.map(([to, text, Icon]) => <NavLink key={to} to={to} end={to === '/'} className={({ isActive }) => `item ${isActive || (to === '/papers' && pathname.startsWith('/exams')) ? 'active' : ''}`}><Icon size={21} aria-hidden />{text}</NavLink>)}
        <div className="foot"><NavLink to="/settings" className={({ isActive }) => `item ${isActive ? 'active' : ''}`}><Gear size={21} aria-hidden />Settings</NavLink></div>
      </nav>
      <main className="main">
        {problem && <Problem text={problem} retry={() => location.reload()} />}
        <Guard at={pathname}>
          <Suspense fallback={<Spinner />}>
            <Routes>
              <Route path="/" element={<Home />} />
              <Route path="/subjects" element={<Subjects />} />
              <Route path="/subjects/:id" element={<SubjectPage />} />
              <Route path="/practice" element={<Practice />} />
              <Route path="/library" element={<Library />} />
              <Route path="/library/:id" element={<Viewer />} />
              <Route path="/papers" element={<Papers />} />
              <Route path="/papers/:id" element={<PaperPage />} />
              <Route path="/exams" element={<Exams />} />
              <Route path="/exams/new" element={<Maker />} />
              <Route path="/exams/:id/edit" element={<Maker />} />
              <Route path="/exams/:id" element={<ExamPage />} />
              <Route path="/classes" element={<Classes />} />
              <Route path="/classes/:id" element={<ClassPage />} />
              <Route path="/sit/:id" element={<Sit />} />
              <Route path="/mark/:id" element={<Marking />} />
              <Route path="/settings" element={<Settings />} />
              <Route path="*" element={<Empty title="This page does not exist"><NavLink className="btn" to="/">Go home</NavLink></Empty>} />
            </Routes>
          </Suspense>
        </Guard>
      </main>
    </div>
  )
}
