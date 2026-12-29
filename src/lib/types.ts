export type QType = 'mcq' | 'numeric' | 'written'
export interface Point { text: string; marks: number }
export interface Answer { value?: string | number; tolerance?: number; unit?: string; show?: string; model?: string }
export interface Body { stem: string; options: string[] | null; answer: Answer; mark_scheme: Point[]; steps: string[] }
export interface Question extends Body {
  id: string; family: string; topic_id: string | null; levels: string[]; type: QType; difficulty: number; marks: number
  book_ref: string | null; owner_id: string | null; is_public: boolean
}
export interface Variant extends Body { id: string; question_id: string; kind: 'wording' | 'numbers' | 'context'; position: number }
export interface Subject {
  id: string; board: 'cambridge' | 'edexcel'; level: 'igcse' | 'as-a'; name: string
  codes: { code: string; label: string; url?: string }[]; offered: string; family: string; papers_url: string | null
}
export interface Topic { id: string; family: string; name: string; position: number }
export type DocKind = 'qp' | 'ms' | 'insert' | 'notes' | 'other'
export interface Doc {
  id: string; owner_id: string; title: string; kind: DocKind; subject_id: string | null; year: number | null; series: string | null
  paper: string | null; topic: string | null; path: string; size_bytes: number; pages: number | null; pair_id: string | null; created_at: string
}
export interface Region { page: number; top: number; bottom: number }
export interface DocQuestion { id: string; document_id: string; number: number; regions: Region[]; ms_regions: Region[]; topic: string | null; done: boolean }
export interface Boundary { grade: string; min: number }
export interface Exam { id: string; owner_id: string; title: string; family: string; level: string; duration_min: number; instructions: string; boundaries: Boundary[]; created_at: string }
export interface ExamItem { id: string; exam_id: string; position: number; type: QType; marks: number; stem: string; options: string[] | null }
export interface ExamKey { item_id: string; answer: Answer; mark_scheme: Point[]; steps: string[]; question_id: string | null }
export interface Klass { id: string; owner_id: string; name: string; family: string | null; join_code: string; created_at: string }
export interface Assignment { id: string; class_id: string; exam_id: string; opens_at: string; due_at: string | null; timed: boolean }
export interface GivenAnswer { value?: string; files?: string[] }
export interface Attempt {
  id: string; exam_id: string; assignment_id: string | null; user_id: string; status: 'in_progress' | 'submitted' | 'returned'
  answers: Record<string, GivenAnswer>; started_at: string; submitted_at: string | null; late: boolean; total: number | null; max_marks: number; feedback: string
}
export interface Mark { attempt_id: string; item_id: string; awarded: number; points: boolean[]; comment: string; source: 'auto' | 'teacher' | 'ai' }
export interface Profile { id: string; email: string; display_name: string; wants_teacher: boolean }
export interface PaperItem extends Body { type: QType; marks: number; question_id: string; topic: string }
export interface PaperInfo { id: string; family: string; levels: string[]; number: number; letter: string; title: string; duration_min: number; total_marks: number; topics: string[] }
export interface Paper extends PaperInfo { instructions: string; boundaries: Boundary[]; items: PaperItem[] }
