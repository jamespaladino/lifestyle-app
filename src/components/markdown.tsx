// Renders AI answers written in Markdown. Raw HTML in the text is shown as text, never run.
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'

const components: Components = {
  p: props => <p className="leading-relaxed [&:not(:first-child)]:mt-3" {...props} />,
  ul: props => <ul className="mt-3 ml-5 list-disc space-y-1" {...props} />,
  ol: props => <ol className="mt-3 ml-5 list-decimal space-y-1" {...props} />,
  li: props => <li className="leading-relaxed" {...props} />,
  h1: props => <h3 className="mt-4 font-serif text-lg" {...props} />,
  h2: props => <h3 className="mt-4 font-serif text-lg" {...props} />,
  h3: props => <h4 className="mt-4 font-medium" {...props} />,
  blockquote: props => <blockquote className="mt-3 border-l-2 border-primary/40 pl-3 font-serif" {...props} />,
  a: props => <a className="underline underline-offset-2" target="_blank" rel="noopener noreferrer" {...props} />,
  code: props => <code className="rounded bg-muted px-1 py-0.5 font-mono text-[0.9em]" {...props} />,
  pre: props => <pre className="mt-3 overflow-x-auto rounded-md bg-muted p-3 text-sm [&_code]:bg-transparent [&_code]:p-0" {...props} />,
  hr: () => <hr className="my-4 border-border" />,
  table: props => <div className="mt-3 overflow-x-auto"><table className="w-full text-sm" {...props} /></div>,
  th: props => <th className="border-b px-2 py-1 text-left font-medium" {...props} />,
  td: props => <td className="border-b px-2 py-1 align-top" {...props} />,
  img: ({ alt }) => <span>{alt}</span>,
}

export function Markdown({ text }: { text: string }) {
  return <div className="min-w-0 wrap-anywhere"><ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>{text}</ReactMarkdown></div>
}
