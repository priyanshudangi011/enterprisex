'use client';

import React from 'react';

/**
 * Safe Markdown renderer using pure React elements (zero dangerouslySetInnerHTML).
 * Supports headings (###), bullet lists (- ), blockquotes (> ), bold (**text**), and inline code (`code`).
 */
export function SafeMarkdown({ content }: { content: string }) {
  const lines = content.split('\n');

  const renderInline = (text: string, keyPrefix: string) => {
    const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
    return parts.map((part, idx) => {
      if (part.startsWith('**') && part.endsWith('**')) {
        return <strong key={`${keyPrefix}-b-${idx}`} className="font-semibold">{part.slice(2, -2)}</strong>;
      }
      if (part.startsWith('`') && part.endsWith('`')) {
        return (
          <code
            key={`${keyPrefix}-c-${idx}`}
            className="px-1.5 py-0.5 rounded bg-slate-200 dark:bg-navy-700 text-tealx-700 dark:text-tealx-400 font-mono text-xs"
          >
            {part.slice(1, -1)}
          </code>
        );
      }
      return <React.Fragment key={`${keyPrefix}-t-${idx}`}>{part}</React.Fragment>;
    });
  };

  return (
    <div className="space-y-1.5 text-sm leading-relaxed">
      {lines.map((line, i) => {
        const trimmed = line.trim();
        if (!trimmed) return <div key={i} className="h-1" />;
        if (trimmed.startsWith('### ')) {
          return <h4 key={i} className="font-semibold text-tealx-600 dark:text-tealx-400 pt-1">{renderInline(trimmed.slice(4), `h-${i}`)}</h4>;
        }
        if (trimmed.startsWith('## ')) {
          return <h3 key={i} className="font-bold text-base pt-1">{renderInline(trimmed.slice(3), `h2-${i}`)}</h3>;
        }
        if (trimmed.startsWith('- ')) {
          return (
            <div key={i} className="flex gap-2 pl-1">
              <span className="text-tealx-500 mt-1">•</span>
              <span>{renderInline(trimmed.slice(2), `li-${i}`)}</span>
            </div>
          );
        }
        if (trimmed.startsWith('> ')) {
          return (
            <blockquote key={i} className="border-l-2 border-tealx-500 pl-3 py-0.5 text-xs italic text-slate-500 dark:text-slate-400">
              {renderInline(trimmed.slice(2), `q-${i}`)}
            </blockquote>
          );
        }
        return <p key={i}>{renderInline(trimmed, `p-${i}`)}</p>;
      })}
    </div>
  );
}
