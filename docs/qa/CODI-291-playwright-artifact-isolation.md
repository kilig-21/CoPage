# CODI-291 并行浏览器验收的产物隔离

CODI-290 中，同一工作树的两个隔离 Compose 项目先后启动了 Playwright。虽然各自拥有后端、数据库和临时前端构建，但测试产物进入同一个目录，出现了 `ENOENT`。有的用例已完成页面操作，却在读取跟踪文件时失败。

浏览器回归现在将产物写到 `frontend/test-results/e2e/<随机 Compose 项目名>/`。控制台的 `Playwright project` 指出对应项目。CI 继续收集 `frontend/test-results/e2e`，现有脚本从该根目录递归处理嵌套的 `trace.zip`。

## 受控复现与失败产物

用工作树的真实 Playwright 配置和两个 Chrome 进程运行小型诊断用例。1280 × 640 进程先写入包含自己项目名的标记，等待 320 × 640 进程完成。两个用例都安排了可辨认的故意失败，以便留下截图和跟踪文件。

| 配置 | 并行结果 |
| --- | --- |
| `0c0b954` | 第二个进程覆盖了产物标记。第一个进程在到达预设失败之前就报告标记冲突。 |
| 候选 | 两个进程分别到达自己的预设失败。读取各自的标记、PNG 尺寸和 `trace.zip`，与项目名及视口一致。 |

在两份嵌套的真实跟踪文件中放入合成密码，运行 CI 使用的脱敏脚本。两份 ZIP 脱敏前分别有 12 和 11 个条目，脱敏后条目数一致且 CRC 可校验，合成密码已替换为脱敏标记。

## 两次完整并行回归

在两个 PowerShell 进程同时设置 `COPAGE_E2E_BROWSER_CHANNEL=chrome` 并运行 `npm.cmd --prefix frontend run test:e2e -- --runtime-image=copage-backend:codi284-local`。

| Playwright 项目 | Chrome 结果 | 用例耗时 |
| --- | --- | --- |
| `copage-prod-qa-ebba12248f18` | 56 项通过 | 5.1 分钟 |
| `copage-prod-qa-a431989720c1` | 56 项通过 | 5.0 分钟 |

两个项目同时拥有各自健康的双后端，并分别通过跨实例协作、断线追赶和 30 次编辑确认。真实浏览器覆盖已有桌面与 320px 流程，包括查找后续写、文档找回和恢复。退出后从两个目录分别读到 `.last-run.json` 的 `passed`，临时栈资源已清理。

494 项前端测试、ESLint 和两次生产前端构建通过。配置保留随机项目名验证，非法项目名命令检查被拒绝。回归使用已有非 root 本地运行镜像，GitHub Actions 的实际上传阶段未在本机运行。
