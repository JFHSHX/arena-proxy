# 交接文档 — arena.ai 反代项目（arena-proxy）

> 交接日期：2026-12-20 · 来源会话：DSH Go 对话《分析一下arena.ai可以进行反代》（2026-12-19 起）

## 0. 交接说明（本文档交给另一台机器时使用）

- **仓库是唯一事实源**：新机器上 `git clone https://github.com/JFHSHX/arena-proxy` 即得全部代码与文档
- `arena-proxy.mjs` 零依赖，任何有 Node 的机器 `node arena-proxy.mjs` 直接可跑
- `scripts/` 的依赖**不在仓库里**，新机器需自备：
  - playwright-core：`npm i playwright-core`（或从原机器拷贝 node_modules）
  - headless shell：`npx playwright install chrome-headless-shell`（或拷贝 `/root/.cache/ms-playwright/` 对应目录）
  - cookie 文件属机密，只能人工转移，**绝不经仓库/聊天/明文传输**
- §4「当前环境状态」只对原机器（2026-12-20 的 proot 环境）有效，新机器上无效
- 截图 `arena-auth-chat.png` 未入库（可能含账号信息），仅存原机器 `/root/workspace/`

## 1. 一句话结论

arena.ai（LMArena 更名后的 AI 竞技场，Arena Intelligence Inc.）**可以反代**。
零依赖 Node 反向代理已实现并全部测试通过；聊天功能浏览器经反代可用（需登录会话），
脚本直调聊天 API 不可行（需要 reCAPTCHA v3 token + 用户会话）。

## 2. 已完成工作

### 2.1 可行性分析（2026-12-19，全部实测）

- 站点结构：Next.js（App Router）→ Vercel 源站 → Cloudflare CDN
- **CF 质询按路径划分，不是全局**：
  - 403 被质询（间歇性）：`/`、`/leaderboard*`、`/nextjs-api/model-catalog`
  - 200 直接通过：`/chat` `/text` `/image` `/direct` `/side-by-side` 等应用路由、
    `/_next/static/*`、robots.txt、`/nextjs-api/bootstrap-user`；
    聊天提交 `/nextjs-api/stream/create-evaluation` 返回 401 JSON（到达源站，未被质询）
- 聊天链路：`POST /nextjs-api/stream/create-evaluation`（新会话）或
  `/nextjs-api/stream/post-to-evaluation/{id}`（续聊），SSE 流式返回；
  请求体含页面 JS 生成的 reCAPTCHA v3 token，且需用户会话 → **脚本直调不可行，浏览器经反代完全可行**

### 2.2 arena-proxy 实现（本地提交 676c970）

- 零依赖 Node 标准库实现，风格同 kook-memory-bridge
- 保留目标站 Host/SNI，HTTP/1.1 上游 + keep-alive 连接池
- 全流式转发（pipe 不缓冲）：SSE 流式输出正常
- WebSocket upgrade 透传（实测 101 握手 + accept key 正确）
- **Set-Cookie 重写**：去掉 `Domain`/`Secure`/`Partitioned`/`SameSite=None`，
  从 rawHeaders 逐枚解析（部分 Node 构建无 `getSetCookie()`，曾因此静默丢 cookie，已修复）；
  不重写的话 `Domain=arena.ai` 的 cookie 在代理域名下被浏览器拒收，会话/质询状态全丢
- **Location 重写**：指向目标站的绝对地址还原为代理 origin；跨域地址（help.arena.ai）原样放行
- 测试结果全过：`/chat` 200（205KB 完整页面）、静态资源 200、bootstrap-user 200 JSON、
  本地源站回归 Set-Cookie/Location/WS 重写 PASS
- 通用设计：`--target` 可换任意 http/https 站点

### 2.3 无头浏览器选型（实测）

- 结论：**Chrome Headless Shell 占用最低且机器已装好**
  （Playwright 自带 chrome-headless-shell-1243，arm64 原生支持，空闲约 206MB 级）
- 关键限制：默认 UA 带 `HeadlessChrome`，对 arena.ai 的 CF 质询路径（`/`）过不去，
  改 UA 也没用（CF 查完整指纹）；但 `/chat` 等无质询页面渲染完全正常

### 2.4 聊天功能验证（登录墙 → 已登录）

- 匿名状态：`/chat` 渲染正常（Next.js 水合完成）但只是落地页，全页无输入框，顶部 Log in / Sign up
- 用户提供 cookie 文件 `/storage/emulated/0/ans/arena.ai.txt`：完整 arena.ai Cookie 头，
  含 `arena-auth-prod-v1.0`（3180 字符）/`v1.1` 会话令牌 + `cf_clearance`，均无 `__Secure-`/`__Host-` 前缀限制
- 会话有效性验证通过：`bootstrap-user` 返回 `userState: "authenticated"`，`/api/me` 200
- cookie 注入 headless 浏览器（domain 设为 127.0.0.1，经代理转发）后**登录墙消失**，
  出现已认证的 composer（"What would you like to do?" + Chat/Model/Modality 控件），
  截图见 `/root/workspace/arena-auth-chat.png`

## 3. 未完成事项（TODO）

1. **端到端发消息未完成**：composer 输入框用标准选择器（textarea / input / contenteditable / role=textbox）
   找不到可见目标，只发现隐藏 file input 和 reCAPTCHA 字段；真实输入框可能在 iframe 或 shadow DOM 里，
   也可能需要先点击激活。
2. ⚠️ **冻结警告**：来源会话最后两条命令「Probe composer and attempt message send」和
   「View screenshot and probe iframe/shadow DOM」在本机（proot + headless Chrome）导致死机，
   **不要原样重跑**。续作时：
   - 拆小步，每步带超时
   - 避免 `querySelectorAll('*')` 全页遍历 + 逐元素 getBoundingClientRect 这类重操作
     （`scripts/arena-auth-send.js` 的探测正是这种模式，疑似死机诱因）
   - 先截图确认页面状态，再决定下一步动作
3. 消息发送成功后需验证 SSE 流式响应（create-evaluation / post-to-evaluation 端点）
4. 顺带记录：NVIDIA playground 的 API 级脚本在 `nvidia-playground-cf` 项目（已有 .nvidia.com 会话），
   与本仓库无关；其匿名聊天面板已下线迁到 /playground，若要续作需重新验证

## 4. 当前环境状态（仅原机器有效，2026-12-20 交接时）

- 反代进程：**运行中**，`node arena-proxy.mjs`（PID 18493，2026-12-20 04:05 启动，127.0.0.1:8790）
- cookie：会话有效；文件在 `/storage/emulated/0/ans/arena.ai.txt`（**机密，永不提交、不进明文/记忆**）
- 截图：`/root/workspace/arena-auth-chat.png`（已登录 composer）

## 5. 运行方式

```bash
cd arena-proxy
node arena-proxy.mjs                # 默认 127.0.0.1:8790 → https://arena.ai
# 浏览器打开 http://127.0.0.1:8790/chat（proot 与 Android 共享网络时手机浏览器可直接访问）
```

## 6. 仓库内容与 scripts/ 依赖

- `arena-proxy.mjs` + `README.md`：代理本体（零依赖）
- `HANDOVER.md`：本文档
- `scripts/`：聊天自动化试验脚本（匿名版 + 登录版，登录版未完成 E2E）
  - playwright-core：`/root/workspace/nvidia-playground-cf/node_modules/playwright-core`
  - headless shell：`/root/.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux-arm64/chrome-headless-shell`
  - cookie 文件路径写死在脚本头部：`/storage/emulated/0/ans/arena.ai.txt`（运行时读取，不入库）

## 7. 安全与合规红线

1. 会话凭据（cookie 文件、令牌）**绝不进 Git / 明文 / 记忆**
2. 反代仅供个人访问，勿批量抓取、转售或违反目标站服务条款
3. 不要尝试绕过 Cloudflare 质询（Headless Shell 改 UA 已实测无效，勿再投入）