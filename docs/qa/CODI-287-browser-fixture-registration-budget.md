# CODI-287 隔离浏览器回归的账号注册额度

恢复 CODI-283 留下的双后端验收时，默认每来源 60 次注册使 Chrome 基线的后 8 项在准备测试账号时收到 HTTP 429。前 45 项通过，其中一项是 CODI-286 的临时复现。被截断的用例覆盖搜索定位和分页、删除与恢复、编辑器输出回焦、打印以及导入导出。测试用例都使用自己的合成账号，协作用例会注册多个账号。

`--browser-smoke` 启动的随机 Compose 项目使用每来源 100 次注册额度。测试仍通过实际 API 注册并登录。项目绑定随机回环端口，使用独立数据卷。常规配置的每来源默认值为 60，专门的双实例限流验收仍使用 8 次每来源、2 次每账号与来源组合的额度。

## 本机验证命令

```powershell
$env:COPAGE_E2E_BROWSER_CHANNEL = 'chrome'
npm.cmd --prefix frontend run test:e2e -- --runtime-image=copage-backend:codi284-local
node scripts/production-compose-check.mjs --auth-limit-smoke --runtime-image=copage-backend:codi284-local
```

两个命令启动不同的临时项目，调用方未传入 `AUTH_REGISTER_IP_LIMIT`。默认 Dockerfile 构建曾在下载 Maven 依赖时收到截断的响应，复验沿用本机从当前后端源码打包的非 root 运行镜像。实际镜像 ID 为 `sha256:316fdfdd48f0a15ef8714e15a2e1bf458582b8e099b6adaf5a5f3171bc27bdd0`。

从浏览器验收的两个容器读回每来源 100、每账号与来源组合 5。专项验收的两个 `prod` 后端读回 8 和 2，实际验证了跨实例共享登录锁定和注册限流、429 与 `Retry-After`，以及锁定到期后可登录。

双后端 Chrome 套件 53 项全部通过，耗时约 4.3 分钟。收尾前从隔离 MySQL 读到 68 个合成账号。原先未进入的 8 项均跑完，其中编辑器输出关闭回焦同时覆盖桌面和 320px。两次运行的跨实例协作和 30 次并发编辑确认均通过。两个临时项目的容器、网络和数据卷已清理。
