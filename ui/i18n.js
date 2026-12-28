// UI language toggle (en/zh). Translates static interface strings marked
// with data-i18n; agent output and protocol files stay as authored.

export const LANG_KEY = 'triagecrew.lang';

const ZH = {
  'An open agentic website for OSS maintainers — networks as data, your browser as the runtime, consent as the boundary.':
    '面向开源维护者的开放智能体网站 —— 网络即数据，浏览器即运行时，同意即边界。',
  'Triage a repository': '分诊一个仓库',
  'GitHub repository': 'GitHub 仓库',
  'Run triage': '开始分诊',
  'Stop': '停止',
  'Inference': '推理模式',
  'Execution budget': '执行预算',
  'Idle — limits enforce depth, invocations, remote calls, and elapsed time.':
    '空闲 —— 预算限制深度、调用次数、远程调用与总时长。',
  'Export event log (JSON)': '导出事件日志 (JSON)',
  'Load any agentic website': '加载任意智能体网站',
  'Peer network URL': 'Peer 网络 URL',
  'Load & run': '加载并运行',
  'Use security_review (jsDelivr)': '使用 security_review (jsDelivr)',
  'Fetches manifest and definition JSON after your consent, checks sly_data rules, validates, and runs locally under your router and limits.':
    '经你同意后获取 manifest 与定义 JSON，检查私有上下文规则，校验后在你的浏览器里按你的 router 与预算运行。',
  'Conformance self-tests': '一致性自检',
  'Run self-tests': '运行自检',
  'Network playground': '网络游乐场',
  'Run edited network': '运行编辑版网络',
  'Copy share link': '复制分享链接',
  'Reset': '重置',
  'Run history': '运行历史',
  'Export history (JSON)': '导出历史 (JSON)',
  'Agent network': '智能体网络',
  'Click any node to inspect': '点击节点查看详情',
  'Report': '报告',
  'Copy markdown': '复制 markdown',
  'Download .md': '下载 .md',
  'Ready to triage open issues': '准备分诊开放 issue',
  'Timeline': '时间线',
  'All': '全部',
  'Boundary': '边界',
  'Private context boundary': '私有上下文边界',
  'When a peer network runs, this panel proves exactly which private-context fields crossed the site boundary and which were withheld.':
    'Peer 网络运行时，这里会证明哪些私有上下文字段跨过了站点边界、哪些被扣留。',
  'Contact another site?': '要联系另一个站点吗？',
  'Allow for this session': '本会话允许',
  'Deny': '拒绝',
};

export function currentLang(storage = localStorage) {
  return storage.getItem(LANG_KEY) === 'zh' ? 'zh' : 'en';
}

export function applyLang(lang, root = document) {
  root.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
  root.querySelectorAll('[data-i18n]').forEach((el) => {
    if (!el.dataset.i18nEn) el.dataset.i18nEn = el.textContent;
    el.textContent = lang === 'zh' ? (ZH[el.dataset.i18nEn] ?? el.dataset.i18nEn) : el.dataset.i18nEn;
  });
}

export function initLangToggle() {
  const btn = document.querySelector('#lang-toggle');
  if (!btn) return;
  let lang = currentLang();
  const render = () => {
    btn.textContent = lang === 'zh' ? 'EN' : '中文';
    applyLang(lang);
  };
  btn.addEventListener('click', () => {
    lang = lang === 'zh' ? 'en' : 'zh';
    localStorage.setItem(LANG_KEY, lang);
    render();
  });
  render();
}
