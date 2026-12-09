import React from 'react';

const inline = (value: string): React.ReactNode[] => {
  const nodes: React.ReactNode[] = [];
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*|\[[^\]]+\]\([^)]+\))/g;
  let last = 0;
  for (const match of value.matchAll(pattern)) {
    const index = match.index ?? 0;
    if (index > last) nodes.push(value.slice(last, index));
    const token = match[0];
    if (token.startsWith('**')) nodes.push(<strong key={index}>{token.slice(2, -2)}</strong>);
    else if (token.startsWith('`')) nodes.push(<code key={index} className="rounded bg-slate-200/70 px-1 py-0.5 font-mono text-[0.9em] dark:bg-slate-700">{token.slice(1, -1)}</code>);
    else if (token.startsWith('*')) nodes.push(<em key={index}>{token.slice(1, -1)}</em>);
    else {
      const link = token.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      const href = link?.[2] || '';
      nodes.push(link && /^https:\/\//i.test(href)
        ? <a key={index} href={href} target="_blank" rel="noreferrer" className="text-fintech-accent underline">{link[1]}</a>
        : link?.[1] || token);
    }
    last = index + token.length;
  }
  if (last < value.length) nodes.push(value.slice(last));
  return nodes;
};

export const MarkdownContent: React.FC<{ content: string }> = ({ content }) => {
  const lines = content.split('\n');
  const blocks: React.ReactNode[] = [];
  let paragraph: string[] = [];
  const flush = () => {
    if (paragraph.length) {
      blocks.push(<p key={`p-${blocks.length}`} className="my-1 whitespace-pre-wrap">{inline(paragraph.join(' '))}</p>);
      paragraph = [];
    }
  };
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.startsWith('```')) {
      flush();
      const code: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].startsWith('```')) code.push(lines[i++]);
      blocks.push(<pre key={`code-${blocks.length}`} className="my-2 overflow-x-auto rounded-lg bg-slate-900 p-3 text-[11px] leading-relaxed text-slate-100"><code>{code.join('\n')}</code></pre>);
      continue;
    }
    if (!line.trim()) { flush(); continue; }
    const heading = line.match(/^(#{1,3})\s+(.+)$/);
    if (heading) {
      flush();
      const Tag = heading[1].length === 1 ? 'h3' : 'h4';
      blocks.push(<Tag key={`h-${blocks.length}`} className="my-2 font-semibold">{inline(heading[2])}</Tag>);
      continue;
    }
    if (/^\|.+\|$/.test(line) && i + 1 < lines.length && /^\|?\s*:?-{3,}/.test(lines[i + 1])) {
      flush();
      const rows = [line, ...lines.slice(i + 2).filter((row) => /^\|.+\|$/.test(row))];
      i += rows.length;
      blocks.push(<div key={`table-${blocks.length}`} className="my-2 overflow-x-auto"><table className="min-w-full border-collapse text-left text-[11px]"><tbody>{rows.map((row, rowIndex) => <tr key={rowIndex}>{row.replace(/^\||\|$/g, '').split('|').map((cell, cellIndex) => {
        const Cell = rowIndex === 0 ? 'th' : 'td';
        return <Cell key={cellIndex} className="border border-fintech-border px-2 py-1.5">{inline(cell.trim())}</Cell>;
      })}</tr>)}</tbody></table></div>);
      continue;
    }
    const list = line.match(/^\s*(?:[-*]|\d+\.)\s+(.+)$/);
    if (list) {
      flush();
      const items = [list[1]];
      while (i + 1 < lines.length) {
        const next = lines[i + 1].match(/^\s*(?:[-*]|\d+\.)\s+(.+)$/);
        if (!next) break;
        items.push(next[1]); i += 1;
      }
      blocks.push(<ul key={`list-${blocks.length}`} className="my-2 list-disc space-y-1 pl-5">{items.map((item, index) => <li key={index}>{inline(item)}</li>)}</ul>);
      continue;
    }
    paragraph.push(line);
  }
  flush();
  return <div className="break-words text-xs leading-6">{blocks}</div>;
};
