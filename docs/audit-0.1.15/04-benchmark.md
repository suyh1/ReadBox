# 04　30 款产品的操作对照

[返回总报告](README.md)　·　[书房和书架](01-library.md)　·　[阅读器](02-reader.md)　·　[同步与宿主](03-platform.md)

## 选样与证据

只按产品计数，跨平台、付费版和免费版合并。按发行的完整客户端分为 20 款商业闭源产品和 10 个开源项目，个别商业产品有开源组件或旧版。选样优先覆盖本地 EPUB、中文阅读、跨端续读、批注及长文查阅。文档阅读器只用于相同任务，书单和社区产品只参考组织方式。

- **采用度的证据各有含义。** 下表 19 款商业产品加 Librera、calibre 共 21 款有至少 100 万商店下载、10 万地区评分或 100 万近期活跃安装中的一项。掌阅另有约 4.9 万中国区评分，因其中文本地 EPUB 场景补入。其余 8 款为有数千至数万 GitHub 星标的开源专项样本。星标反映项目关注度，无法据此推算使用人数。下载也可能包含预装、重复安装。所有数字取自本轮调研时返回的页面，商店、语言、抓取时间会造成差异。
- **如何读表。** 产品名或规模链接给出数据出处，功能如另有手册就在行为旁补链。第三列仅列能核实的能力。最后一列均为对 ReadBox 的建议，编号可查详表。没有对 30 个客户端逐台试用、同设备测速、统计月活或进行用户访谈，不能把功能介绍视作操作满意度。
- **取舍依据。** 一项做法能否减少常用操作、避免误写、让读者找回原文，优先于功能数量。离线书库无需书城、社交关系、账户墙或联网语音。涉及同步的做法要服从原书留在本机、用户明确选择目标的约束。

## 商业客户端

| 样本 | 规模证据 | 可核实的动作 | ReadBox 可采用的具体变更 |
|---|---|---|---|
| C01 Amazon Kindle | [Play 1 亿+](https://play.google.com/store/apps/details?id=com.amazon.kindle) | 试读、离线读、跨设备从之前的位置接续 | L05–06、S08–09。空库明确区分自己的书和样章。续读按钮先说明书名与位置，云端迟到只提示切换。 |
| C02 Google Play 图书 | [Play 10 亿+](https://play.google.com/store/apps/details?id=com.google.android.apps.books) | [长按多选、加入自建书架、移除下载](https://support.google.com/googleplay/answer/9402600?hl=zh-Hans) | L14–16、L23。提供显式「选择」与长按同入口。把移出分组、移除本机副本、清理个人记录分开。 |
| C03 Rakuten Kobo | [Play 1,000 万+](https://play.google.com/store/apps/details?id=com.kobobooks.android) | [设备书库提供分类过滤](https://help.kobo.com/hc/en-us/articles/360017676993-Use-the-search-filter-on-your-Kobo-eReader) | L14–15。阅读状态互斥，收藏可叠加。显示结果数及可单独取消的条件。 |
| C04 Moon+ Reader | [Play 1,000 万+](https://play.google.com/store/apps/details?id=com.flyersoft.moonreader) | 支持触区、硬件键和滑动动作配置，可调翻页与视觉选项 | R04、R14、R42。先提供默认触区图和左右互换，再开放自定义。切换滚动模式时解释动作语义。 |
| C05 ReadEra | [Play 5,000 万+](https://play.google.com/store/apps/details?hl=en&id=org.readera) | 可循书内浏览历史查阅，进度线可导航，区分书和章节的页数 | R03、R09、R11、R25。把静态线改成带预览的定位器，显示「本章第几屏」和「全书约多少」，可回到跳转前。 |
| C06 PocketBook Reader | [Play 1,000 万+](https://play.google.com/store/apps/details?id=com.obreey.reader) | 支持离线打开、目录、笔记、间距边距、朗读和跨设备接续 | R05、R40、S09。书已在本机时先展示可读内容，排版和远端连接分别反馈。 |
| C07 FBReader | [Play 1,000 万+](https://play.google.com/store/apps/details?id=org.geometerplus.zlibrary.ui.android) | 书库和阅读位置可选云同步，可用自有字体 | S01、S06、R37。列出原书、位置、书摘各自的去向。字体名反映实际可用能力。 |
| C08 eReader Prestigio | [Play 1,000 万+](https://play.google.com/store/apps/details?id=com.prestigio.ereader) | 封面与列表两种浏览方式，最近阅读、按作者等整理 | L07、L16–18。宽屏支持紧凑列表，保留上次视图。无封面或书名很长时突出文字和作者。 |
| C09 Libby | [Play 1,000 万+](https://play.google.com/store/apps/details?id=com.overdrive.mobile.android.libby) | 用标签建书单，阅读时查词、划线、加笔记或书签 | L14、R26、R28。将「想读」一类个人意图区别于读完状态。选文后先给复制、划线、笔记，查词按本机能力呈现。 |
| C10 Cantook by Aldiko | [Play 1,000 万+](https://play.google.com/store/apps/details?id=com.aldiko.android) | 用分类、合集组织书库，提供字体和主题 | L14、L21、R35。保持视图筛选轻量，合集归属在详情可改。纸张与应用主题作用域分开说。 |
| C11 Apple 图书 | [美区 20.5 万评分](https://apps.apple.com/us/app/apple-books/id364709193) | 每日阅读目标、连续阅读与年度回顾，支持纵向滚动 | L30–36、R04。先给当天实读和明确单位，把选中历史日期与今日目标分组。翻页与滚动按模式响应。 |
| C12 微信读书 | [中国区 172 万评分](https://apps.apple.com/cn/app/微信读书/id952059546) | 从每日数据回顾阅读历史和笔记，提供朗读 | L25–27、L31–34、R44。让记录能回到书和笔记。需先增加分书分日记录，老数据只展示已有总量。 |
| C13 QQ 阅读 | [中国区 42 万评分](https://apps.apple.com/cn/app/QQ阅读/id487608658) | 产品说明分别呈现图文精排与听书场景 | R16、R34、R44。测试图片、题注和脚注，保留原书排版。让朗读在正文工具中可见，说明仅用本机语音。 |
| C14 番茄小说 | [中国区 540 万评分](https://apps.apple.com/cn/app/番茄小说-热门漫剧全本小说电子书阅读器/id1468454200?platform=ipad) | 听书强调合成音色、重音和韵律 | R44。给一段真实标点的本章试听，用户可选现有离线声音和速度。语音不可用时给原因及系统设置指引。 |
| C15 起点读书 | [中国区 18 万评分](https://apps.apple.com/cn/app/起点读书-看小说听书的阅读神器/id534174796?platform=ipad) | 题材分类和主题书单并存 | L14–16。大书库用个人书单聚合跨作者内容，书单不改变未读或收藏。保留无分组默认视图。 |
| C16 掌阅 | [中国区 4.9 万评分](https://apps.apple.com/cn/app/掌阅-引领品质阅读/id463150061) | 本地 EPUB 导入，可自定义封面、背景、字体，支持多设备同步 | L08、L18、S01。针对无封面提供本机书封样式或替换图。文案明确两端仍要各自导入同一文件。 |
| C17 Wattpad | [Play 1 亿+](https://play.google.com/store/apps/details?id=wp.wattpad) | 书库、阅读列表、离线下载及跨设备接续 | L12、L21、S08。详情同时显示文件可用性与可续读的位置，缺文件时直接修复关联。 |
| C18 Goodreads | [Play 1,000 万+](https://play.google.com/store/apps/details?id=com.goodreads) | 区分想读、在读、读过、中止及个人书单，目标可调整 | L06、L14、L22、L36。把读者主动标记和进度百分比分开，已读完提供重读，允许取消读完且保留位置。 |
| C19 Xodo | [Play 1,000 万+](https://play.google.com/store/apps/details?id=com.xodo.pdf.reader) | 对文档文本可做高亮、下划线及加字等不同操作 | R26–27、R31。选中原文与点已有划线展示不同菜单，明确新增、编辑或撤销。避免把 PDF 固定坐标带到 EPUB。 |
| C20 Adobe Acrobat Reader | [Play 5 亿+](https://play.google.com/store/apps/details?hl=en&id=com.adobe.reader) | 可搜索、导航、调整阅读呈现，提供评论和标记 | R21–23、R29–31。读者能区分查原文与查自己的批注。查找保留命中序号，评论有保存结果。 |

## 开源项目

| 样本 | 规模或关注度 | 可核实的动作 | ReadBox 可采用的具体变更 |
|---|---|---|---|
| O01 calibre | [60 天内启动的安装约 287 万](https://www.calibre-ebook.com/dynamic/calibre-usage) · [源码](https://github.com/kovidgoyal/calibre) | [书内链接支持前进、后退，可复制位置](https://manual.calibre-ebook.com/viewer.html) | R03、R09、R24–25、R33。保存独立的跳转历史和阅读进度。导出中用书标识和文字位置帮助回查。 |
| O02 Librera Reader | [Play 1,000 万+](https://play.google.com/store/apps/details?hl=en&id=com.foobnix.pdf.reader) · [源码](https://github.com/foobnix/LibreraReader) | [指定格式与目录、列表或网格、最近进度、设置备份](https://librera.mobi/) | L08–10、L16–17、S34。用户主动选文件或目录，先预检和去重，导入报告给失败重试。离线迁移另有入口。 |
| O03 KOReader | [约 31.9k 星](https://github.com/koreader/koreader) | [手册展示触区和非触摸设备按键，含进度同步章节](https://koreader.rocks/user_guide/) | R08、R14、R42。第一次进入显示可关闭的触区示意，从帮助随时回看。工具和翻页均能用键盘操作。 |
| O04 Koodo Reader | [约 29.2k 星](https://github.com/koodo-reader/koodo-reader) | [WebDAV 等同步和备份，笔记多格式导出，标签](https://github.com/koodo-reader/koodo-reader/blob/dev/README_cn.md) | R33、S06、S34。分开「可读书摘导出」与「可恢复书库备份」，展示覆盖内容、目的地及条数。 |
| O05 Anx Reader 安读 | [约 9.4k 星](https://github.com/Anxcye/anx-reader) | [按章节或时间整理笔记、颜色筛选、导出，WebDAV 可传书与记录](https://raw.githubusercontent.com/Anxcye/anx-reader/main/README.md) | L26、R30、R33、S06。增加可靠时间戳后开放按时间回顾，老记录保留未知。导出可选当前结果。 |
| O06 Readest | [约 27.5k 星](https://github.com/readest/readest) | [侧栏含目录、书签、笔记和搜索，底栏区分章节及全书，手机有朗读入口](https://readest.com/docs/reading) | R11–12、R17、R44。把搜索也接入可停靠侧栏。搜索、目录、书摘切换不丢查询和滚动位置。 |
| O07 Foliate | [约 8.9k 星](https://github.com/johnfactotum/foliate) | [发行记录列出鼠标前进后退键支持](https://github.com/johnfactotum/foliate/releases) | L04、R09。桌面侧键与可见的返回共用同一历史，先退细节，再回查询列表。验证多次往返。 |
| O08 Thorium Reader | [约 3k 星](https://github.com/edrlab/thorium-reader) | [全文搜索、朗读、辅助功能元数据、可分享批注及 NVDA 演示](https://www.edrlab.org/software/thorium-reader/) | R08、R18、R26、R44。用读屏核对工具入口、选区、章节和弹窗回焦。声音不可用时仍能读正文。 |
| O09 Zotero | [约 16.2k 星](https://github.com/zotero/zotero) | [支持 EPUB](https://www.zotero.org/blog/zotero-7/)，[PDF 批注转笔记会附原文链接](https://www.zotero.org/support/pdf_reader) | L27、R29、R33。区分引文和自己的想法，保留出处及回到原段的入口。EPUB 用 CFI 定位，另留原句兜底。 |
| O10 SumatraPDF | [约 18.3k 星](https://github.com/sumatrapdfreader/sumatrapdf) | [历史前进后退用 Alt 加左右键，与翻页命令分开](https://www.sumatrapdfreader.org/docs/Keyboard-shortcuts) | R04、R09、R14。翻页、按屏滚动和历史跳转用独立命令，焦点在输入框时尊重编辑按键。 |

## 不同产品习惯冲突时如何决定

| 争议 | 对照与选择 | 可以推翻建议的验证结果 |
|---|---|---|
| 书房与书架是否合并 | C08、O02 强调最近阅读和书库。先保留四个主入口，将书房明确为「续读和最近」、书架明确为「全部图书和整理」，去掉同书重复。 | 若初次使用者仍反复在两页间找书，比较「一个书库，顶部续读」原型，按首次选对入口、找到指定书耗时决定。 |
| 沉浸式开书还是展示工具 | C04、O03 展示操作多样性，O06 区分手机工具。首开给可跳过的操作提示，后续直达正文，保留键盘显示工具。 | 若观察到提示挡字、学过仍反复误翻，改为初次显示常规工具并让读者决定是否默认专注。 |
| 自动跟随还是询问位置 | C01、C06 说明跨设备接续的价值，O01 说明跳转历史的价值。单一可信位置自动续读，有分歧时本机先开，保留两个可读落点。 | 上次共同位置一致且只有另一端前进时，用户若总要手动跳转，应优化可信单向更新，禁止读者已经翻页后突然跳页。 |
| 高级能力放多深 | C04 的可配置性、C05 的快捷入口和 O06 的侧栏各有适用场景。首层只留常用动作，长尾设置可搜索并能恢复。 | 查词、排版、朗读任务中任何一个需反复滚到底找，调整首层次序。用首次点击与操作步数验证，避免按功能总数排名。 |
| 书摘怎样算安全 | O04、O05、O09 支持带走或回查笔记。ReadBox 另有多版本合并机制，先确保预览、撤销、恢复，再拓展输出格式。 | 断网重启、冲突中新增第三版、换目录、批量导出后任一场景出现漏项或误删，停止扩充格式，先修数据路径。 |
