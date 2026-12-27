# Tasks — TriageCrew

顺序即优先级：先把能演示的骨架跑通，再补 peer、安全与打磨。
积分 2027-01-01 15:59（北京时间）到期，Task 1–7 尽量在 12 月 31 日前跑完。

## Phase 1 — 骨架与数据层（12 月 28 日）

- [ ] 1. 初始化 Site A 仓库结构（按 structure steering），index.html 空壳 + styles.css 基础样式
- [ ] 2. 写发布物：agent-manifest.json、links.json、networks/maintainer_triage.network.json
      （4 个 agent，instructions 写完整，function.parameters 用 JSON Schema）
- [ ] 3. runtime/validator.js + tests/validator.test.js（合法/重复名/缺失引用/front 不一致/环）
- [ ] 4. runtime/manifest-loader.js + tests（base 推导、exact-match 失败、hocon 相对路径解析）
- [ ] 5. runtime/events.js + runtime/budget.js + tests/budget.test.js

## Phase 2 — Runtime 与 Demo 模式（12 月 29 日）

- [ ] 6. runtime/site-actions.js：fetch_issues / fetch_repo_labels（GitHub REST，参数校验，
      限流与 404 的具名错误），附带 sample data 兜底
- [ ] 7. runtime/fake-llm.js：确定性状态机，关键词分类，必须能触发 security 升级路径
- [ ] 8. runtime/agent-loop.js：委托循环、function schema 生成、结果回传、历史截断、错误传播
- [ ] 9. ui 基础版：输入框 + Run + timeline 渲染 + 报告区；Demo 模式端到端跑通真实仓库

## Phase 3 — Peer 站与信任边界（12 月 30 日）

- [ ] 10. Site B 仓库：agent-manifest.json + security_review 网络（3 个 agent）+ 落地页
- [ ] 11. runtime/consent.js + 同意弹窗 UI（origin + 目的 + 将发送内容；拒绝路径可见）
- [ ] 12. peer 加载全流程：links.json 解析 → consent → manifest → exact-match → 定义校验 →
      本地运行 → 结果回传；支持粘贴任意 peer URL
- [ ] 13. runtime/sly-data.js + tests/sly-data.test.js + 私有上下文面板（sent/withheld 明细）

## Phase 4 — BYOK 与可观测性（12 月 31 日）

- [ ] 14. runtime/llm-client.js（OpenAI 兼容 function calling）+ ui/settings.js
      （预设 OpenAI/Otari/DeepSeek/自定义，localStorage，可删除，缺 key 明确报错）
- [ ] 15. ui/graph.js：SVG agent 图，激活高亮，peer 网络虚线边界 + origin 标签
- [ ] 16. 预算表 + 模式指示器 + 事件日志导出 JSON
- [ ] 17. 自检面板：invalid network / cycle / over-budget / denied origin 四项一键自检

## Phase 5 — 打磨与提交（1 月 1–10 日，不依赖积分）

- [ ] 18. 两站部署 GitHub Pages，线上全流程验证（Demo + BYOK + peer + 拒绝路径）
- [ ] 19. 按规范 §6 互操作检查逐条自查，缺项补齐；README 写完整（概念/运行/发布自己的网络/规范映射）
- [ ] 20. 截图 3–4 张（主界面、peer 同意弹窗、私有上下文面板、自检面板）
- [ ] 21. 录 <2 分钟视频（本人讲解，脚本见 submission/devpost-draft.md），上传 YouTube 公开
- [ ] 22. Devpost 表单填写并提交（目标 1 月 10 日前，截止 1 月 12 日 00:00 北京时间）
