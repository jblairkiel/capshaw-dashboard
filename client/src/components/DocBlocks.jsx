import { markTerms } from '../lib/howItWorksSearch';
import WorkflowChart from './WorkflowChart';

// ─── Documentation blocks ─────────────────────────────────────────────────────
//
// How the words of the FAQ's/How it works page are drawn. Both tabs use the
// same blocks (see server/lib/howItWorks.js and server/lib/faq.js): a
// paragraph, a list, numbered steps, a note, a table or a flowchart, with
// **bold** inside the text and whatever was searched for marked.

// Text with whatever was searched for marked.
export function Marked({ text, terms }) {
  const pieces = markTerms(text, terms);
  if (!pieces.some(piece => piece.hit)) return text;
  return pieces.map((piece, i) =>
    piece.hit ? <mark key={i} className="bg-church-gold/30 text-inherit rounded-sm px-0.5">{piece.text}</mark> : <span key={i}>{piece.text}</span>);
}

// "**bold** and plain" → text with <strong>s.
export function Rich({ text, terms = [] }) {
  return String(text || '').split(/(\*\*[^*]+\*\*)/).filter(Boolean).map((part, i) =>
    part.startsWith('**')
      ? <strong key={i} className="text-church-navy"><Marked text={part.slice(2, -2)} terms={terms} /></strong>
      : <Marked key={i} text={part} terms={terms} />);
}

// Every box on a documentation chart is a real part of how it works, so they
// are all drawn as "done" rather than some looking not-yet-reached.
function Diagram({ chart }) {
  const visited = (chart.nodes || []).filter(n => n.kind === 'step').map(n => n.id);
  return <WorkflowChart chart={chart} visited={visited} legend={false} />;
}

export function Block({ block, terms }) {
  if (block.p !== undefined) return <p className="text-sm text-gray-600 leading-relaxed"><Rich text={block.p} terms={terms} /></p>;
  if (block.list) {
    return (
      <ul className="list-disc pl-5 space-y-1.5 text-sm text-gray-600">
        {block.list.map((item, i) => <li key={i}><Rich text={item} terms={terms} /></li>)}
      </ul>
    );
  }
  if (block.steps) {
    return (
      <ol className="list-decimal pl-5 space-y-1.5 text-sm text-gray-600 marker:text-church-gold marker:font-semibold">
        {block.steps.map((item, i) => <li key={i}><Rich text={item} terms={terms} /></li>)}
      </ol>
    );
  }
  if (block.note) {
    return (
      <p className="text-sm text-gray-700 bg-church-cream/60 border-l-4 border-church-gold rounded-r-lg px-3 py-2">
        <Rich text={block.note} terms={terms} />
      </p>
    );
  }
  if (block.table) {
    return (
      <div className="overflow-x-auto -mx-1">
        <table className="w-full text-sm border-collapse min-w-[28rem]">
          <thead>
            <tr>{block.table.head.map(h => <th key={h} className="text-left text-xs font-semibold uppercase tracking-wide text-gray-500 border-b border-gray-200 px-2 py-1.5">{h}</th>)}</tr>
          </thead>
          <tbody>
            {block.table.rows.map((row, r) => (
              <tr key={r} className="border-b border-gray-100 align-top">
                {row.map((cell, c) => (
                  <td key={c} className={`px-2 py-1.5 ${c === 0 ? 'font-medium text-church-navy whitespace-nowrap sm:whitespace-normal' : 'text-gray-600'}`}><Rich text={cell} terms={terms} /></td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  if (block.chart) return <Diagram chart={block.chart} />;
  if (block.workflow) {
    return (
      <>
        {block.intro && <p className="text-sm text-gray-600 leading-relaxed"><Rich text={block.intro} terms={terms} /></p>}
        <Diagram chart={block.chart} />
      </>
    );
  }
  return null;
}
