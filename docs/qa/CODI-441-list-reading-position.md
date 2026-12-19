# CODI-441 从文档列表和项目中续读长稿

基线 `e4469a0`。在隔离双后端中用相同的 48 段合成走访稿，按 Enter 打开列表中的标题，滚动到第 27 段。桌面用编辑器返回按钮，窄屏用浏览器后退，焦点回到原链接后按 Enter 再开。表中为第 27 段顶部相对视口的纵坐标。

| Chrome 入口 | 离开前 | 改前重开 | 改后重开 |
| --- | ---: | ---: | ---: |
| 我的文档，1280 × 850 | 260 px | [1018 px](assets/codi441/before-reading-library-1280.png) | [256 px](assets/codi441/after-reading-library-1280.png) |
| 项目，1280 × 850 | 260 px | [1018 px](assets/codi441/before-reading-project-1280.png) | [256 px](assets/codi441/after-reading-project-1280.png) |
| 我的文档，320 × 640 | 260 px | [1704 px](assets/codi441/before-reading-library-320.png) | [256 px](assets/codi441/after-reading-library-320.png) |
| 项目，320 × 640 | 260 px | [787 px](assets/codi441/before-reading-project-320.png) | [256 px](assets/codi441/after-reading-project-320.png) |

工作台对照在两档改前改后均为 256 px。三个入口共用已有的标签页内存记录，按服务、账号、文档和已保存版本核对。刷新清除记录。搜索命中、分享章节、直接地址和首次新建不主动请求续读。

- 另用独立只读账号从「与我协作」打开。两档重开第 27 段均在 260 px。暂缓协作同步后主动滚到第 11 段，放行后仍在 260 px。作者插入新版序言再重开时，序言位于 227 px 和 163 px。
- 实测标题筛选草稿、项目筛选和原行焦点保留。从列表返回后再经工作台重开，目标段落仍完整可见。窄屏启用减少动态效果，沿用即时定位。
- 生产构建、前端 511/511、ESLint 通过。双后端 Chrome 相关 11/11，包含慢同步、列表往返、章节和深段落搜索。本项未跑浏览器全量，未专项测试图片重新排版、其他浏览器、实体触屏与屏幕阅读器。
