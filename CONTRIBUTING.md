# 参与贡献

感谢你愿意改进 Wikipedia Live Mirror！这是一个保持**零运行时依赖**的小项目，原则如下：

1. **先开 Issue 再提大改动**：Bug 修复可以直接 PR；新增路由、配置项或重构请先说明动机。
2. **保持零依赖**：运行时只使用 Web 标准 API（`fetch`、`Response`、`Cache API` 等）与 Node.js 内置模块；提交前请确认 `package.json` 没有新增 dependencies。
3. **补测试**：`npm test` 必须全部通过。HTML/CSS/URL 重写相关的改动请在 `test/fixtures/` 里补充或调整样例，并在 `test/*.test.mjs` 增加断言。
4. **遵守媒体白名单**：`/media` 只允许 `upload.wikimedia.org` 与 `maps.wikimedia.org`，不要添加任意主机代理。
5. **不要绕过安全清理**：不要恢复上游 `<script>`、事件处理器或 `javascript:` 链接。
6. **请求上游要合规**：保留 `User-Agent`、超时与缓存；不要做高频循环抓取。

## 本地检查清单

```bash
npm test                              # 单元 + 集成测试
node scripts/dev-server.mjs --mock    # 本地预览（离线）
npm run smoke                         # 有外网时直连维基百科冒烟
npx wrangler pages functions build    # 确认 Pages Functions 能编译
```

## 提交信息

推荐使用简短的中文或英文 conventional 风格，例如：

- `fix(media): 修正文件名含逗号时 srcset 被误切分`
- `feat(home): 首页增加历史上的今天`
- `docs: 补充自定义域名部署说明`
