# CoPage 共页

CoPage 是面向课程小组和小型团队的富文本文档工作区。成员可以邀请同伴一起编辑，按小组和项目整理资料，并用搜索、历史版本和回收站找回内容。

[本地运行](#本地运行) · [双人协作演示](#本地协作演示) · [一次编辑如何保存](#一次编辑如何保存) · [使用与交付文档](#使用与交付文档)

[研发协作与版本评审](docs/governance/README.md) · [产品愿景](docs/product/VISION.md) · [滚动路线](docs/product/ROADMAP.md) · [第一阶段基准](docs/releases/v0.5/README.md)

演示入口为本地运行的 [http://localhost:5173](http://localhost:5173)，目前尚未公网部署。

![CoPage 工作台，显示校园阅读节的三份资料和资料索引](docs/media/copage-workspace.png)

## 可以做什么

- **一起编辑**　查看同伴的在线状态与光标，按文档授予只读或可编辑权限。断线后可追赶已保存的版本，未确认内容保留在当前浏览器。
- **整理资料**　用小组、项目和模板组织文档，按权限搜索标题和正文。支持图片、富文本与纯文本导入导出，以及浏览器打印。
- **找回内容**　预览历史、标记重要版本、恢复误删文档。恢复旧正文会生成新版本，便于继续协作。

| 富文本编辑 | 历史版本 |
| --- | --- |
| ![两位成员在线编辑校园阅读节活动方案](docs/media/copage-editor.png) | ![在历史版本中预览活动方案的初稿](docs/media/copage-history.png) |

## 本地运行

需要 JDK 21、Maven 3.9+、Node.js 22.13+（22 系列）或 24+，以及 Docker Compose。以下命令在仓库根目录执行，首次启动需要下载依赖。

**Windows** 启动 Docker Desktop，然后双击 [启动CoPage.cmd](启动CoPage.cmd)。两个服务都显示可用后，打开 [http://localhost:5173](http://localhost:5173)。

**分终端启动** 以下后端命令适用于 Bash。手动使用 PowerShell 时按本地使用指南生成密钥。

```sh
docker compose up -d
COPAGE_CONFIG_MODE=local SERVER_ADDRESS=127.0.0.1 JWT_SECRET="$(node -p "require('node:crypto').randomBytes(32).toString('hex')")" mvn -f backend/pom.xml spring-boot:run
npm --prefix frontend ci
npm --prefix frontend run dev
```

打开 [http://localhost:5173](http://localhost:5173) 注册账号并新建文档。邀请另一个账号成为协作者，用独立的浏览器会话打开同一文档可体验双人编辑。常用端口、演示账号和停止步骤见[本地使用指南](docs/本地使用指南.md)。

### 本地协作演示

本地服务就绪后，可显式导入一套「校园阅读节」样例。在仓库根目录运行以下命令，端口填本地后端的实际端口。

```sh
node scripts/demo-seed.mjs http://127.0.0.1:8080
```

1. 在普通窗口登录 `testA`，在隐私窗口或另一浏览器登录 `testB`。两者的本地演示密码均为 `123456`。
2. 在两个窗口从工作台进入「搜索」，输入正文里的「报名」，用回车提交。打开「校园阅读节｜活动方案」，两边都能看到在线成员。
3. 在 `testB` 的正文输入一句破冰提问。`testA` 的窗口会显示这句话，无需刷新。等两边显示「所有修改已保存」，在 `testA` 点右上角的「更多」（窄屏为 `⋯`），打开「历史版本」，选择版本 0 查看编辑前的初稿。
4. 在 `testB` 从编辑器左上角返回搜索结果，打开「校园阅读节｜现场清单」。编辑器状态显示「只读 · 内容已同步」。「校园阅读节｜筹备会议」只出现在 `testA` 的搜索结果中。

脚本仅访问回环地址，使用本地演示账号。重复执行会保留已导入文档的内容、回收站状态和权限。若导入后共享请求失败，可用 `testA` 从对应文档的「更多 → 协作者管理」手动授权。

## 一次编辑如何保存

前端使用 React 18、Vite、Quill 2 和 Ant Design，后端使用 Java 21、Spring Boot 3.5 与 MyBatis/JDBC。浏览器通过 WebSocket 发送编辑，服务端用自研 OT 按已提交版本变换并发操作。MySQL 在同一事务中保存正文、版本、操作日志与幂等收据，事务成功后才确认操作。

```mermaid
flowchart LR
    Browser["React · Quill"] <-->|HTTP / WebSocket| Backend["Spring Boot · Java OT"]
    Backend <-->|正文、版本与收据| MySQL[(MySQL)]
    Backend <-->|文档锁、在线状态与广播| Redis[(Redis)]
    Backend -->|提交后通知| RabbitMQ[RabbitMQ]
    RabbitMQ -->|异步快照| Backend
    Backend <-->|可重建的检索副本| Elasticsearch[(Elasticsearch)]
    Backend <-->|图片上传| MinIO[(MinIO)]
```

Redis 协调多实例的文档锁和增量广播。MySQL 在提交时标记检索待更新，后台批量更新 Elasticsearch。搜索按 MySQL 权限过滤。历史和文档内容可从 MySQL 恢复，图片由 MinIO 持久化。

## 交付范围

当前提供本地演示及隔离环境的启动、健康检查和备份恢复验证。视觉验收覆盖主要页面的桌面与窄屏。公网入口、真实服务器恢复演练和系统中文输入法仍待对应环境验证。知识平台和 AI 功能属于后续规划。

## 使用与交付文档

- [本地使用指南](docs/本地使用指南.md)和[本地交付候选说明](docs/本地交付候选说明.md)
- [接口约定](docs/接口约定.md)、[数据库设计](docs/数据库设计.md)和[历史保留策略](docs/历史版本与保留策略.md)
- [数据库迁移](docs/数据库结构迁移.md)、[部署准备与备份恢复](docs/后端服务器部署.md)
- [开发与验收沿革](docs/开发与验收沿革.md)、[交付验收清单](docs/交付验收清单.md)和[产品交付质量复核](docs/产品交付质量复核.md)。沿革保存原 README 的过程记录，质量复核列出验收边界。
- [Playwright 浏览器冒烟](docs/qa/CODI-124-playwright.md)。在隔离 Compose 环境验证编辑、协作和资料恢复。
- [发布说明](CHANGELOG.md)和[上线评审交付报告](docs/上线评审交付报告.md)。
