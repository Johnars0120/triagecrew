import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderMarkdown } from '../ui/markdown.js';

test('renders h1-h4 headings, unordered lists, and ordered lists cleanly', () => {
  const html = renderMarkdown([
    '# Main',
    '## Section',
    '### Subsection',
    '#### Detail',
    '- bullet one',
    '* bullet two',
    '### Steps',
    '1. First step',
    '2. Second step',
    'Paragraph after list.',
  ].join('\n'));

  assert.match(html, /<h1>Main<\/h1>/);
  assert.match(html, /<h2>Section<\/h2>/);
  assert.match(html, /<h3>Subsection<\/h3>/);
  assert.match(html, /<h4>Detail<\/h4>/);
  assert.match(html, /<ul>\n<li>bullet one<\/li>\n<li>bullet two<\/li>\n<\/ul>\n<h3>Steps<\/h3>/);
  assert.match(html, /<ol>\n<li>First step<\/li>\n<li>Second step<\/li>\n<\/ol>\n<p>Paragraph after list\.<\/p>/);
});

test('renders inline code without transforming markdown inside it', () => {
  const html = renderMarkdown('Check `**not bold** [x](https://a.test)` and **real bold**.');
  assert.equal(
    html,
    '<p>Check <code>**not bold** [x](https://a.test)</code> and <strong>real bold</strong>.</p>',
  );
});

test('renders safe http/https links and blocks dangerous schemes', () => {
  const html = renderMarkdown(
    'See [issue #415](https://github.com/org/repo/issues/415?a=1&b=2) and ' +
    '[bad](javascript:alert(1)) and [data](data:text/html,<script>x</script>).',
  );
  assert.match(
    html,
    /<a href="https:\/\/github\.com\/org\/repo\/issues\/415\?a=1&amp;b=2" target="_blank" rel="noopener noreferrer">issue #415<\/a>/,
  );
  assert.ok(!html.includes('href="javascript:'));
  assert.ok(!html.includes('href="data:'));
  assert.ok(!html.includes('<script>'));
});

test('escapes raw HTML before applying markdown (XSS protection)', () => {
  const html = renderMarkdown(
    '<script>alert("xss")</script>\n<img src=x onerror=alert(1)>\n[x](https://a.test" onclick="alert(1))',
  );
  assert.ok(!html.includes('<script>'));
  assert.ok(!html.includes('<img'));
  assert.match(html, /&lt;script&gt;/);
  assert.ok(!html.includes('onclick="alert(1)"'));
});

test('renders tables with alignment separator rows and inline formatting', () => {
  const html = renderMarkdown([
    '| Issue | Pattern | Priority |',
    '| :--- | :---: | ---: |',
    '| **#415** | `token-leak` | P0 |',
  ].join('\n'));

  assert.match(html, /<th>Issue<\/th><th>Pattern<\/th><th>Priority<\/th>/);
  assert.match(html, /<td><strong>#415<\/strong><\/td><td><code>token-leak<\/code><\/td><td>P0<\/td>/);
  assert.ok(!html.includes(':---'));
});

test('renders fenced code blocks without inline parsing', () => {
  const html = renderMarkdown('```json\n{"a": "**raw**", "tag": "<b>"}\n```');
  assert.equal(html, '<pre><code>{&quot;a&quot;: &quot;**raw**&quot;, &quot;tag&quot;: &quot;&lt;b&gt;&quot;}</code></pre>');
});
