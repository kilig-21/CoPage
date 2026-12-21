# CODI-466 · 刚打开的文档离开列表后仍可重开

基线 `ecd74ec`。隔离双后端和合成账号，在桌面按 Enter 返回工作台或文档列表，窄屏开启减少动态效果并用浏览器后退。每次独立创建稿件，用同一次往返的编号核对结果。

- 工作台打开第六篇，阅读期间同账号另建一篇。原稿掉出最近六篇，原先焦点停在工作台标题。改后保留最近六篇顺序，列表后单独显示刚查看的文档。按 Enter 回到原稿。
- 「我的文档」在「我创建」按原名筛选，输入「走访后记」但不提交。在编辑器把原稿改为「街角，灯火未熄」。改前返回只有空结果，改后还可看到新标题，按 Enter 重开同一篇，筛选条件和输入都保留。

| 视口 | 工作台 | 我的文档 | 末页消失 | 协作稿核对失败 |
| --- | --- | --- | --- | --- |
| 1280 × 850 | [改前](assets/codi466/before-recent-return-1280.png) · [改后](assets/codi466/after-recent-return-1280.png) | [改前](assets/codi466/before-library-return-1280.png) · [改后](assets/codi466/after-library-return-1280.png) | [回到第一页](assets/codi466/after-return-shrink-1280.png) | [可单独重试](assets/codi466/after-retry-existing-1280.png) |
| 320 × 640 | [改前](assets/codi466/before-recent-return-320.png) · [改后](assets/codi466/after-recent-return-320.png) | [改前](assets/codi466/before-library-return-320.png) · [改后](assets/codi466/after-library-return-320.png) | [回到第一页](assets/codi466/after-return-shrink-320.png) | [可单独重试](assets/codi466/after-retry-existing-320.png) |

## 数据和交互边界

- 已有行从站内入口打开，返回仍有原行时不追加请求。缺行才用原编号读取一次元数据，按当前账号权限确认最新标题。路由不携带标题，未提交输入不进地址。新建稿与项目仍沿用各自的状态接口。
- 两档均实测 21 篇缩到 20 篇，自动回第一页后保留入口和未提交输入。延迟核对期间主动提交新词，旧响应不再显示，焦点留在输入框。
- 两个账号分别实测可编辑和只读。所有者改名后，协作者返回时模拟元数据 503。等待和失败均可继续输入，键盘单独重试成功后回焦。真实撤权、删除合成稿后均不显示原稿链接或旧标题。
- 生产构建、ESLint、前端 522/522、隔离双后端 Chrome 专项 10/10 通过，含同名、无额外读取、项目和新建稿回归。未测其他浏览器、实体触屏、读屏器、导入和副本入口。沿用现有链接样式，无新增动效。
