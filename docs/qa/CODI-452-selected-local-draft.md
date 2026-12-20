# CODI-452 同一篇文档的多份本地草稿

在 `e0e2468` 上，隔离双后端 Chrome 以合成账号在两个标签打开「校刊｜书店访谈」，拦下协作 op，依次写入「街角书店采访提纲」和「周末开店时间已确认」，待本地保存后关闭。工作台选择较早的记录 2，先下载富文本副本，再按 Enter 继续处理并下载恢复窗口副本。

改前，两档清单副本都是「街角书店采访提纲」，恢复窗口却是「周末开店时间已确认」。改后，清单、恢复窗口和同步完成的正文都是「街角书店采访提纲」。截图中的清单与窗口来自同一次操作，可按保存时间核对。

| 视口 | 改前清单与窗口 | 改后清单与窗口 |
| --- | --- | --- |
| 1280 × 850 | [记录 2](assets/codi452/before-draft-row-1280.png) → [错选](assets/codi452/before-draft-choice-1280.png) | [记录 2](assets/codi452/after-draft-row-1280.png) → [对应记录](assets/codi452/after-draft-choice-1280.png) |
| 320 × 640 | [记录 2](assets/codi452/before-draft-row-320.png) → [错选](assets/codi452/before-draft-choice-320.png) | [记录 2](assets/codi452/after-draft-row-320.png) → [对应记录](assets/codi452/after-draft-choice-320.png) |

清单用站内导航状态传递所选记录的存储键、保存时间、可读性和序号。正文不进入导航状态或地址。编辑器从当前账号和文档已校验的草稿中匹配，单独分配临时客户端标识，避免清理其他记录。常规打开仍优先当前标签，再按保存时间排序。

| 风险 | 桌面 | 窄屏 | 核对结果 |
| --- | --- | --- | --- |
| 等待文档请求时移除目标 | [提示](assets/codi452/after-draft-omit-1280.png) | [提示](assets/codi452/after-draft-omit-320.png) | 仅打开原文档，其他草稿逐字节不变 |
| 下载副本后记录发生变化 | [恢复被阻止](assets/codi452/after-draft-feedback-1280.png) | [恢复被阻止](assets/codi452/after-draft-feedback-320.png) | 保持按钮焦点，窄屏警告下缘从[调试时的 539](assets/codi452/interim-draft-feedback-320.png) 移到 487 px，完整落在 496 px 可见边界内 |
| 确认丢弃时记录已变化 | [保护提示](assets/codi452/after-draft-check-1280.png) | [保护提示](assets/codi452/after-draft-check-320.png) | 返回清单，两份记录均与变化后的存储值一致 |

自动回归另测目标仍由另一标签使用时不弹出其他草稿。恢复和确认丢弃只处理所选记录，另一份逐字节保留。窄屏启用减少动态效果，未新增动效。

生产构建、ESLint、前端 519/519、双后端 Chrome 专项 15/15 通过。未跑本轮浏览器全量，未覆盖实体设备、其他浏览器及读屏器。跨标签归属沿用 BroadcastChannel 探测，未模拟系统冻结标签或两个标签同时确认的极端竞态。
