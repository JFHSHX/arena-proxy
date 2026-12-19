# scripts/ — 聊天自动化试验脚本

| 文件 | 用途 | 状态 |
|---|---|---|
| arena-chat-test.js / arena-chat-test2.js | 匿名状态探测 /chat（登录墙、输入框排查） | 已完成，确认匿名只是落地页 |
| arena-auth-test.js | 注入 cookie → 验证登录墙消失、composer 出现 | 已通过（截图 arena-auth-chat.png） |
| arena-auth-send.js | 定位输入框并尝试发送测试消息 | **未完成，有死机风险**（见 ../HANDOVER.md §3） |

## 依赖说明

以下路径为**原开发机**（Android proot）的绝对路径；在其他机器上需替换为本地等价物
（安装方式见 ../HANDOVER.md §0）。

- playwright-core：`/root/workspace/nvidia-playground-cf/node_modules/playwright-core`
- headless shell：`/root/.cache/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-linux-arm64/chrome-headless-shell`
- cookie 文件：`/storage/emulated/0/ans/arena.ai.txt`（运行时读取，**不入库**）
- 前置条件：arena-proxy 在 127.0.0.1:8790 运行