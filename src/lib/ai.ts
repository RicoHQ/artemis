import type { GivenAnswer, Point } from './types'

/** What an AI marker gets and gives back. A person always confirms the marks. */
export interface MarkRequest { stem: string; scheme: Point[]; marks: number; answer: GivenAnswer }
export interface MarkSuggestion { points: boolean[]; comment: string }
export interface AiMarker { name: string; suggest: (r: MarkRequest) => Promise<MarkSuggestion> }

/**
 * No AI is connected yet. To add one, set this to an AiMarker that calls a
 * server function (never a key in the browser). The marking page then shows a
 * "Suggest marks" button by itself.
 */
export const aiMarker: AiMarker | null = null
