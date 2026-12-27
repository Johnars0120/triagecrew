// Pure, XSS-safe markdown renderer for agent reports. Always HTML-escapes the
// full source string before applying markdown syntax transforms, and permits
// only http(s) URLs in links.

export function escapeHtml(text) {
  return String(text ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

function renderInline(escapedLine) {
  // Split on inline code spans first so **bold** and [links](url) inside
  // `code` are never transformed (collision-free; no sentinel characters).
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
        .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
    })
    .join('');
}

export function renderMarkdown(md) {
  const lines = escapeHtml(String(md ?? '').replace(/\r\n/g, '\n')).split('\n');
  const html = [];
  let inTable = false;
  let tableHeaderDone = false;
  let listTag = null; // 'ul' | 'ol' | null
  let inCode = false;
  let codeLines = [];

  const closeTable = () => {
    if (inTable) {
      html.push('</table>');
      inTable = false;
      tableHeaderDone = false;
    }
  };
  const closeList = () => {
    if (listTag) {
      html.push(`</${listTag}>`);
      listTag = null;
    }
  };

  for (const line of lines) {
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

    const heading = /^(#{1,4})\s+(.*)$/.exec(line);
    if (heading) {
      closeList();
      const level = heading[1].length;
      html.push(`<h${level}>${renderInline(heading[2])}</h${level}>`);
      continue;
    }

    const ulMatch = /^[-*]\s+(.*)$/.exec(line);
    if (ulMatch) {
      if (listTag !== 'ul') {
        closeList();
        html.push('<ul>');
        listTag = 'ul';
      }
      html.push(`<li>${renderInline(ulMatch[1])}</li>`);
      continue;
    }

    const olMatch = /^\d+\.\s+(.*)$/.exec(line);
    if (olMatch) {
      if (listTag !== 'ol') {
        closeList();
        html.push('<ol>');
        listTag = 'ol';
      }
      html.push(`<li>${renderInline(olMatch[1])}</li>`);
      continue;
    }

    closeList();
    if (trimmed) html.push(`<p>${renderInline(line)}</p>`);
  }

  if (inCode) {
    html.push(`<pre><code>${codeLines.join('\n')}</code></pre>`);
  }
  closeTable();
  closeList();
  return html.join('\n');
}
