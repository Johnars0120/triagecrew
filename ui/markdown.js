// Pure, XSS-safe markdown renderer for agent reports. Always HTML-escapes the
// full source string before applying markdown syntax transforms, and permits
// only http(s) URLs in links.

export function escapeHtml(text) {
  return String(text ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

function renderInline(escapedLine) {
  // Split on inline code spans first so **bold**, *italic*, and [links](url)
  // inside `code` are never transformed (collision-free; no sentinels).
  return escapedLine
    .split(/(`[^`]+`)/g)
    .map((part, idx) => {
      if (idx % 2 === 1) {
        return `<code>${part.slice(1, -1)}</code>`;
      }
      return part
        .replace(
          /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
          '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>',
        )
        .replace(/\*\*\*(.+?)\*\*\*/g, '<strong><em>$1</em></strong>')
        .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
        .replace(/(?<!\*)\*([^*\s](?:[^*\n]*?[^*\s])?)\*(?!\*)/g, '<em>$1</em>');
    })
    .join('');
}

export function renderMarkdown(md) {
  const lines = escapeHtml(String(md ?? '').replace(/\r\n/g, '\n')).split('\n');
  const html = [];
  let inTable = false;
  let tableHeaderDone = false;
  let listTag = null; // 'ul' | 'ol' | null
  let inOlItem = false;
  let inSubUl = false;
  let prevWasOlLine = false;
  let inCode = false;
  let codeLines = [];

  const peekNextNonEmpty = (fromIdx) => {
    for (let j = fromIdx + 1; j < lines.length; j++) {
      if (lines[j].trim() !== '') return lines[j];
    }
    return '';
  };

  const closeTable = () => {
    if (inTable) {
      html.push('</table>');
      inTable = false;
      tableHeaderDone = false;
    }
  };
  const closeSubUl = () => {
    if (inSubUl) {
      html.push('</ul>');
      inSubUl = false;
    }
  };
  const closeOlItem = () => {
    closeSubUl();
    if (inOlItem) {
      html[html.length - 1] = `${html[html.length - 1]}</li>`;
      inOlItem = false;
    }
  };
  const closeList = () => {
    if (listTag === 'ol') {
      closeOlItem();
      html.push('</ol>');
    } else if (listTag === 'ul') {
      html.push('</ul>');
    }
    listTag = null;
    prevWasOlLine = false;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    if (/^```/.test(trimmed)) {
      closeTable();
      closeList();
      if (inCode) {
        html.push(`<pre><code>${codeLines.join('\n')}</code></pre>`);
        inCode = false;
        codeLines = [];
      } else {
        inCode = true;
      }
      continue;
    }
    if (inCode) {
      codeLines.push(line);
      continue;
    }

    if (/^\|.*\|$/.test(trimmed)) {
      closeList();
      const cells = trimmed.slice(1, -1).split('|').map((c) => c.trim());
      if (cells.every((c) => /^:?-{1,}:?$/.test(c))) continue;
      if (!inTable) {
        html.push('<table>');
        inTable = true;
        tableHeaderDone = false;
      }
      const tag = tableHeaderDone ? 'td' : 'th';
      tableHeaderDone = true;
      html.push(`<tr>${cells.map((c) => `<${tag}>${renderInline(c)}</${tag}>`).join('')}</tr>`);
      continue;
    }
    closeTable();

    if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      closeList();
      html.push('<hr>');
      continue;
    }

    const heading = /^(#{1,4})\s+(.*)$/.exec(line);
    if (heading) {
      closeList();
      const level = heading[1].length;
      html.push(`<h${level}>${renderInline(heading[2])}</h${level}>`);
      continue;
    }

    const olMatch = /^\d+\.\s+(.*)$/.exec(line);
    if (olMatch) {
      if (listTag !== 'ol') {
        closeList();
        html.push('<ol>');
        listTag = 'ol';
      } else {
        closeOlItem();
      }
      html.push(`<li>${renderInline(olMatch[1])}`);
      inOlItem = true;
      prevWasOlLine = true;
      continue;
    }

    const indentedUlMatch = /^(?: +|\t)[-*]\s+(.*)$/.exec(line);
    const ulMatch = /^[-*]\s+(.*)$/.exec(line);
    if (listTag === 'ol' && (indentedUlMatch || (ulMatch && (prevWasOlLine || inSubUl)))) {
      const content = (indentedUlMatch ?? ulMatch)[1];
      if (!inSubUl) {
        html.push('<ul>');
        inSubUl = true;
      }
      html.push(`<li>${renderInline(content)}</li>`);
      prevWasOlLine = false;
      continue;
    }

    if (ulMatch) {
      if (listTag !== 'ul') {
        closeList();
        html.push('<ul>');
        listTag = 'ul';
      }
      html.push(`<li>${renderInline(ulMatch[1])}</li>`);
      prevWasOlLine = false;
      continue;
    }

    if (!trimmed) {
      // Keep an ordered list open across blank lines when followed by another
      // ordered item or an indented sub-bullet (common in LLM outputs).
      if (listTag === 'ol') {
        const next = peekNextNonEmpty(i);
        if (/^\d+\.\s+/.test(next) || /^(?: +|\t)[-*]\s+/.test(next)) {
          prevWasOlLine = false;
          continue;
        }
      }
      closeList();
      continue;
    }

    closeList();
    html.push(`<p>${renderInline(line)}</p>`);
  }

  if (inCode) {
    html.push(`<pre><code>${codeLines.join('\n')}</code></pre>`);
  }
  closeTable();
  closeList();
  return html.join('\n');
}
