// Loads the conversation screen when it first opens: its Markdown renderer is large, and most visits never use it.
import { lazy, Suspense, type ComponentProps } from 'react'
import type { ConversationView as View } from './conversation'

const LazyView = lazy(() => import('./conversation').then(module => ({ default: module.ConversationView })))
export type { ConversationStart } from './conversation'

export function ConversationView(props: ComponentProps<typeof View>) {
  return <Suspense fallback={null}><LazyView {...props} /></Suspense>
}
