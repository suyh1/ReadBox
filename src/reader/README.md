# 阅读体验与 EPUB 适配

当前实现和测试见[改造核对表](../../docs/audit-0.1.15/implementation.md)。下方调研记录了各阶段选型的背景。

## 调研与实现取舍

2026-11-30 对照了 16 个独立项目，闭源和开源各 8 个。依据为开发者文档、发布说明、商店介绍及项目仓库。同一产品的不同平台合并为一项。下表记录能从一手资料核查的操作，启动速度、排版质量和手势手感仍需用同一 EPUB、设备和字号实测。

### 闭源阅读器

| 项目 | 可核查的操作 | ReadBox 的取舍 | 来源 |
| --- | --- | --- | --- |
| 微信读书 | 按天记录阅读数据，可回顾阅读历史和笔记 | 已有本机阅读足迹。这次把自己的笔记列为可独立筛选的书摘，方便找回当时写下的想法 | [腾讯的产品说明](https://apps.apple.com/cn/app/微信读书/id952059546) |
| Apple 图书 | 调整每天的阅读分钟数，可从书籍菜单标记已读完，也可按作者整理书库 | 已有每日目标。这次在单书详情补上完成标记，书架增加作者排序，同一作者的书再按书名排列 | [阅读目标](https://support.apple.com/zh-cn/guide/iphone/iph6013e96f4/27/ios/27) · [整理图书](https://support.apple.com/zh-cn/guide/iphone/iphab219b91/27/ios/27) |
| Rakuten Kobo | 在「我的图书」中过滤已读、未读图书 | 本次增加「未读」「已读完」。已读完的书回翻到前面查资料时，仍可在「已读完」找到 | [Kobo 书架筛选](https://help.kobo.com/hc/en-us/articles/360017676993-Use-the-search-filter-on-your-Kobo-eReader) |
| Google Play 图书 | 在书库内标记读完或未读完，也支持自定义书架和批量整理 | 本次支持撤销完成标记。批量操作留待大书库场景评估 | [书库整理指南](https://support.google.com/googleplay/answer/9402600?hl=zh-Hans) |
| Moon+ Reader | 书架有作者与收藏入口，可查看单书阅读时间、速度 | 已有收藏和累计时长。本次用现有作者字段排序，排序时仍可叠加书名搜索及状态筛选 | [产品功能](https://www.moondownload.com/) |
| Amazon Kindle | 跨设备同步阅读位置、笔记和划线 | WebDAV 分别保存进度和书摘，两个设备并发编辑时保留各版供读者选择 | [Kindle 同步说明](https://digprjsurvey.amazon.com/csad/help/node/GGFEXXS8Z7DPJSTN) |
| Readwise Reader | 可以给划线添加个人笔记和标签 | 本次让「含笔记」只呈现附有个人文字的摘录，同时可在摘录原文和笔记中检索。标签体系留待跨书回顾时评估 | [划线、标签与笔记](https://docs.readwise.io/reader/docs/faqs/highlights-tags-notes) |
| BookFusion | 单书摘录可回到所在章节，另有汇集全书库高亮的页面 | 单书书摘和书房全库检索均可回到原文，书房结果同时显示来源书和章节 | [高亮回顾与导出](https://support.bookfusion.com/hc/en-us/articles/4406953784973-Adding-Deleting-and-Exporting-Highlights) |

### 开源阅读器

| 项目 | 可核查的操作 | ReadBox 的取舍 | 来源 |
| --- | --- | --- | --- |
| Koodo Reader | 提供书签、笔记、高亮及高亮搜索 | 本次将书签、划线和含笔记的摘录接入同一个筛选面板。带笔记的划线可从后两种入口找到 | [项目说明](https://github.com/koodo-reader/koodo-reader/blob/dev/README_cn.md) · [高亮搜索界面文案](https://github.com/koodo-reader/koodo-reader/blob/dev/src/assets/locales/zh-CN.json) |
| Librera Reader | 指定扫描目录建立书库，支持排序、过滤以及列表或网格浏览 | 本次扩展现有网格的筛选和排序。自动扫盘涉及 Android 目录授权，继续使用明确的文件导入入口 | [书库功能说明](https://librera.mobi/) |
| Foliate | 目录、批注和书签可在侧栏查阅，侧栏可停靠或折叠 | 宽屏下可将目录或书摘固定在正文旁，侧栏挤占双页所需空间时自动重排为单页 | [项目发布说明](https://github.com/johnfactotum/foliate/releases) |
| Anx Reader（安读） | 笔记可按章节或时间排序、按颜色筛选，支持 Markdown 等格式导出 | 本次先利用旧书摘已有的章节和笔记内容检索，保留整本导出。新书摘现已支持按修改时间排序 | [项目功能表](https://github.com/Anxcye/anx-reader) |
| calibre E-book viewer | 既能搜索书中正文，也能查看高亮和导航到书签 | 保留「书内搜索」查全书正文，本次新增的「搜索本书书摘」只查自己的记录。两处各自保留查询词 | [阅读器手册](https://manual.calibre-ebook.com/viewer.html) |
| KOReader | 统计可按日历查看每天的阅读记录，也能查看当前书籍的统计 | 已有 7 天、30 天阅读足迹和单书累计时长。保留真实按日采集的数据，旧书累计时长沿用原记录 | [统计插件](https://github.com/koreader/koreader/blob/master/plugins/statistics.koplugin/main.lua) |
| Readest | 在阅读视图中查看脚注、使用目录与搜索、编辑和导出书摘 | 已有原地脚注、目录、阅读主题与排版设置。此次筛选继续复用原书 CFI，查看结果后可返回跳转前的位置 | [阅读文档](https://readest.com/docs/reading) |
| Thorium Reader | 面向桌面键盘和读屏用户提供 EPUB 阅读导航 | 已有键盘翻页和具名控件。本次筛选可用键盘操作，在详情中改状态使书卡移出当前列表时，关闭详情会将焦点还给筛选按钮 | [EDRLab 产品说明](https://www.edrlab.org/software/thorium-reader/) |

### 组件和动效的设计对照

下列三项单独用于评审交互细节。项目的九条动效准则见 [AGENTS.md](../../AGENTS.md)。

| 参考 | 用什么动作验收 ReadBox | 资料 |
| --- | --- | --- |
| SwiftUI 共享几何转场 | 打开书籍详情后立即关闭，观察封面位置和尺寸是否沿原路径返回。在详情内改为已读完、使原卡片移出筛选列表后，关闭应回到当前筛选按钮 | [MatchedGeometryProperties](https://developer.apple.com/documentation/swiftui/matchedgeometryproperties) |
| Vaul 底部抽屉 | 从相同高度慢拖和快甩，比较释放后选择的锚点。滚动面板正文时应能正常读完内容，轻点把手也可切换高度 | [抽屉实现](https://github.com/emilkowalski/vaul/blob/main/src/index.tsx) |
| Motion 弹簧动效 | 比较轻按按钮、按住后释放、连续点按的缩放轨迹。ReadBox 使用有轻微超调的 CSS 曲线近似回弹，开启减少动效后直接呈现稳定状态 | [Spring values](https://motion.dev/docs/spring-value) |

### 跨书检索、书摘同步与桌面侧栏

1. **跨书找笔记**。书房检索已加载的本地书摘元数据，无需逐本解压 EPUB。结果按来源书显示书名、作者和章节，点击后按该条书摘的 CFI 定位。列表按 50 条分批呈现。
2. **跨设备改书摘**。旧书摘按记录内容生成稳定版本标识，后续编辑生成新版本。每台设备合并仍可见的版本和被替换或删除的版本标识。只有编辑时见过的旧版本会被新操作取代，所以网络延迟、重传和系统时钟差异不会覆盖另一份并发修改。强 ETag 负责保护服务器文件的读改写，设定读完状态、删除本机 EPUB 都不会产生云端书摘删除记录。[用户操作与冲突示例](../../README.md#书摘同步与冲突)
3. **桌面对照阅读**。固定侧栏和弹窗共用同一套目录、搜索与书摘控件。正文容器宽度变化时会触发 EPUB 重排，并按当前阅读位置恢复。窄窗和专注阅读临时收起侧栏，恢复宽度或退出专注后沿用固定偏好。

## 数据与渲染

- IndexedDB 分开保存书架记录与 EPUB 原文。导入以文件内容的 SHA-256 去重，修改书签、笔记和阅读进度时使用读写事务。移除时写入回收时间。确认永久删除才清理两个存储区和本书草稿。
- epub.js 装载书脊、出版样式、插图与字体。定位和书摘保存为 EPUB CFI。书架百分比按书脊位置和当前章节页数估算，改变字号不会改写书摘锚点。
- 章节在禁用脚本的沙箱 iframe 中渲染。章节内容策略只允许书内替换得到的资源；脚注以文本呈现。搜索逐章读取独立文档，每批最多增加 200 条，可继续查找，可匹配跨行内标签的文字。
- 支持 EPUB 3 的 noteref、doc-noteref 以及多看 duokan-footnote。按引用章节解析相对路径和片段，同章或跨章脚注可原地展开。普通书内链接跳转后可返回。[多看脚注约定](https://github.com/Aeroblast/EpubFootnoteAdapter)

## 验收

内置《书页之间》为项目原创 EPUB 3，含三个章节、目录与脚注。桌面安装包冒烟检查使用临时书架验证开书、脚注、跨章检索、批注、续读及显示设置。

还需在用户授权的多看精排样书上，对照多看 App 的版本、字号、视口逐章核对内嵌字体、图注、竖排与分页。小米真机的系统文档选择器、返回手势、原生语音与银河麒麟 ARM64 软件绘制性能需要单独验收。
