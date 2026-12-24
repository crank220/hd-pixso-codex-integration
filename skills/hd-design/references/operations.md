# 图层操作

全部操作送往 `pixso_patch`，同时传 `scopeToken` 和最新 `expectedRevision`。声明式数据不支持脚本。

## 复用业务组件

按业务对象和状态分别选择来源。用户指定的来源、禁止范围、版本和保真要求优先。只对缺失的部分往下查，保留已确认的可用内容。

1. **Pixso 原生组件**。核对同端、同用途、同状态的实例、主组件和变体。用项目已有实例、团队库实例或下方的参考资源导入，读回组件身份、属性和布局。仅找到通用按钮、输入框时，仍需继续查整个业务弹窗。
2. **Pixso 可编辑图层**。同文件优先 clone 已有 Frame 或 Group。跨文件且允许复用时，用 Pixso 原生复制或下方的 FRAME 模板。普通 Group 不能直接当成 FRAME 模板。复制前核实选择和命令是否可用，粘贴后读回父级、类型、子层、尺寸与图片。只读标记本身不足以断定不可复制。明确禁止复制时尊重限制，不绕过权限。确认未成功后先检查并处理本次误插入内容，再切换来源。
3. **实际系统 UI 还原**。找不到匹配原稿、原稿是其他状态、无复制权限或工具无法保留结构时，按[浏览器自动检测](ego-workflow.md#浏览器自动检测)选择具备所需能力的工具访问已获准的系统，沿真实入口打开同一状态。不需要先申请源稿编辑权限。只查看必要界面，不触发发布、删除或提交。不能跨入用户排除的模块。示例中，选择资源从「首页 → 新建投放 → 添加内容」进入并核对素材库页签，素材详情从「我的空间 → 点击素材」进入。节目库选中态、上传弹窗都不能替代素材选择态。实际路径按当前任务确认。
   - 记录入口路径、状态、视口和缩放。用 `getBoundingClientRect()` 量取容器及子元素的相对坐标和尺寸，用 `getComputedStyle()` 核对布局、间距、字体、行高、色值、圆角、描边、阴影及蒙层。按需检查选中、悬停、禁用、滚动等可见变化。区分 CSS 像素与截图像素，响应式尺寸按目标视口复核。只保留必要的非敏感测量数据。
   - 以系统实测值还原结构，在授权目标画板使用可编辑的容器、文字、适用实例和获准素材。弹窗保留当前任务来源页与蒙层。不可将整张截图当作结果，也不能把可见网页图片默认视为可导入素材。对照系统截图与 pixso_preview 逐项修正位置、换行、裁切和控件状态。标明估计值与无法验证的部分。
4. **规范补齐**。前三项均无可用对应状态时，按已确认需求和项目规范补齐。业务定义不清、用户指定必须用原实例、目标无编辑权限等问题仍按原约束处理。

交付时区分原生实例、普通图层复用、系统实测还原和按规范新设计。写明实际来源与未验证项。首稿记录方式见[分步绘制](ego-workflow.md)。

### 参考资源导入

1. 只绑定本次允许复用的来源。用 `pixso_begin({kind:"reference",...})` 获取只读令牌，在源文件调用 `pixso_read({scopeToken,reuse:{action:"discover",nodeId}})`。对指定子树逐页读取 reuse.rows，下一页传 offset 为 nextOffset 和同版 revision，直至 nextOffset 为空。每行 nodeId 是引用资源的图层。resource.id 是源文件内的依赖 ID，不能作为目标 ID。跳过隐藏层和废稿。resolved 表示读到资源身份，发布和账号权限以原生导入结果为准。
2. 同会话、同连接模式绑定可编辑目标。按实际用途选择行，reference 指向该行的源图层及快照版本。用目标 scopeToken 和最新 expectedRevision 提交 pixso_patch。目录库仍使用 library-* 和 libraryId。参考导入无需改目录，也不接受任意 Key。新建实例从主组件及变体开始，按需显式传源实例公开的 TEXT、BOOLEAN 属性，核实嵌套覆盖。传 projectRoot 时 reference-instance 还需传真实 semantic。

```json
[
  {"op":"reference-instance","key":"save","parentId":"目标容器","reference":{"scopeToken":"源令牌","revision":"源版本","nodeId":"源实例"}},
  {"op":"reference-style","nodeId":"目标标题","slot":"text","reference":{"scopeToken":"源令牌","revision":"源版本","nodeId":"源标题"}},
  {"op":"reference-variable","nodeId":"目标标记","field":"visible","reference":{"scopeToken":"源令牌","revision":"源版本","nodeId":"源标记"}}
]
```

3. 样式可选 fill、stroke、text、effect、grid，使用源图层同一槽位。变量仅限 visible 布尔绑定。核对主组件 Key、变体、覆盖值、共享样式及变量别名。不可解析或混合引用先查获准来源。权限不足立即停止该操作，禁止发布源库或绕过限制。参考版本变动时重新读取，不能把已缓存的源快照当作实时同步。

### 内置占位图

用户要求通用占位，或缺少适用的获准图片且允许示意时，在 `pixso_patch` 的新增、更新或模板覆盖中使用以下属性。图片随插件安装，无需参考令牌、外部链接或本地路径。

```json
{"props":{"imageFill":{"placeholder":"group-writing","scaleMode":"FILL"}}}
```

「多人书写」是 800 × 451 的横版照片。缩略图和封面可用 FILL 裁切，完整预览用 FIT。同一条记录在列表和详情中复用同一张图。每次只选 placeholder、sourceId、imageHash 中的一项，不能同时设置 fill。保留无图状态，头像、特定商品、二维码等有明确内容要求的位置按业务要求处理。记录待替换项。

### 参考图片导入

封面、缩略图、头像、人像、视频帧等图片位，在写入前先从参考稿取图，不用纯色块或几何图形代替。

1. 用 `kind:"reference"` 绑定设计师稿或已有页面的有效画板，调用 `pixso_read({scopeToken,reuse:{action:"images",nodeId}})`。结果按使用次数排序，每行给出 imageHash、uses、format、bytes 和 samples（图层名、尺寸、scaleMode）。按 nextOffset 与同版 revision 翻页。隐藏层和废稿跳过。
2. 按 samples 判断用途：横版大图对应封面或视频帧，方形小图对应头像，与目标图片位的比例和语义对应后再选。status 为 unavailable 或 hash-mismatch 的行不能使用。
3. 在目标范围用 `{"op":"update","nodeId":"目标图片层","props":{"imageFill":{"imageHash":"参考返回的hash","scaleMode":"FILL"}}}` 写入；template 的 overrides 同样可传。封面裁切用 FILL，商品主体完整显示用 FIT。插件在目标文件创建图片并核对 hash，读回一致才算完成。
4. 只使用获准复用的来源。参考稿图片与目标业务明显不符时（如设备产品配人像），保留可替换的版式，在画板外列出待替换素材，不把示意图写成正式素材。

### 浏览器原生复制

用于已获准跨文件复制的单个 FRAME、GROUP 或 INSTANCE。整个过程沿用同一浏览器、同一账号和同一 MCP 连接模式。只复制请求内的业务内容。浏览器原生复制会替换系统剪贴板。不要读取原内容、模拟剪贴板载荷、把文本或截图当成原生图层粘贴。

1. 先按[能力检测](ego-workflow.md#浏览器自动检测)用 `pixso_browser_route` 请求 `required:["native-copy-paste"]`。按返回值探测后再调用，直到 use。明确指定 Chrome 传 `requested:"chrome-devtools"`。技术能力不足且未开始粘贴时可用其他已授权方案，权限、接管或写入不明时停止。
2. 在源端核对授权节点、源快照与复制命令，目标端确认可编辑容器。目标范围调用 `pixso_read({scopeToken,reuse:{action:"prepare-copy",reference,parentId,provider,probes}})`，传实际选中的 provider 和同一组 probes。首稿先建立当前分区并传 stepId。保留 reuse.copyId。sourceUrl、targetUrl 仅用于核对和定位，缺失时从已确认的文件链接定位，不能猜节点。对照文件标识、页面、图层树及画布选择，确认目标不会粘到页面根或另一容器。
3. 两端标签均就绪后按 reuse.actions 分步执行。先选源图层，确保焦点在画布，退出文字编辑。复制后切到目标标签，复核选择仍是目标容器且没有对话框，再粘贴一次。若复制失败或无法确认有正确的源选择，不执行粘贴。原生复制可能覆盖系统剪贴板，不在两次快捷键间复制链接或其他内容。
   - Ego 在同一任务空间用 `task.tabs()` 识别两页，用已观察到的图层定位并核对焦点。在源页执行 `await source.keyboard.press("ControlOrMeta+c")`，在目标页执行 `await target.keyboard.press("ControlOrMeta+v")`。不要调用会改写内容的 keyboard.paste。
   - Chrome DevTools MCP 用 list_pages 确认两页 ID，select_page 选源页并置前，核对后用 press_key 发送 Control+C，再 select_page 选目标页并置前，重新核对后用 press_key 发送 Control+V。macOS 使用 Meta。参数和按键名称按当前工具声明。禁止用脚本构造非受信任事件替代原生快捷键。
4. 看到新增图层后，在同一目标令牌上调用 `pixso_read({scopeToken,reuse:{action:"verify-copy",copyId}})`。未同步时只重读，禁止重复粘贴。no-new-child、ambiguous、parent-unavailable、needs-review 都需核实落点、意外改动和差异。不可按名称批量清理。structure-matched 只确认已检查的结构和属性。实际检查图片、图标、蒙层、裁切、字体及混合样式截图后，再用最新 revision 替换业务内容。插件不自动撤销浏览器写入。copyId 仅在本会话的目标范围内有效，最长 30 分钟。

### 跨文件模板

1. 用 `kind:"reference"` 绑定，在 pixso_read 分页查看完整结构后选择一个 FRAME。按工具 schema 确认支持 subtree。
2. 为每个可见 TEXT 显式提供业务文案。图片层用目标范围已有图片的 sourceId，或按[参考图片导入](#参考图片导入)传 imageHash；商品主体需要完整显示时用 FIT，封面按项目裁切规范选 FILL。没有素材时先查授权素材库。仍缺失且适合通用示意时使用[内置占位图](#内置占位图)，标明待替换项，禁止将几何示意图当成交付素材。原生实例或复杂图标先在目标准备相应库实例或图标，再用 cloneId 替换整个子树，确认尺寸、变体及属性。
3. 保留来源层级、自动布局和同组的排版。默认不传 subtree 时只复用单层。传入时按深度优先顺序展开，隐藏层和废稿跳过。根使用 key，后续层依次为 key_1、key_2。所有操作展开后合计最多 50 项。较大的页面按工具栏、卡片、表单行或弹窗内容区分批，沿用外层布局。每批读回后核对同用途参考节点。

下面是单个操作的结构示例，使用时换成已绑定的真实节点。

```json
{
  "op": "template", "key": "card", "parentId": "目标画板",
  "reference": {"scopeToken":"参考范围","revision":"参考版本","nodeId":"来源容器"},
  "props": {"name":"产品卡片"},
  "subtree": {"overrides":[
    {"nodeId":"标题层","props":{"text":"会议一体机"}},
    {"nodeId":"图片层","props":{"imageFill":{"sourceId":"目标范围的产品照片","scaleMode":"FIT"}}},
    {"nodeId":"操作图标","cloneId":"目标范围的图标实例"}
  ]}
}
```

## 常用操作

```json
{
  "scopeToken": "由 pixso_begin 返回",
  "expectedRevision": "由 pixso_read 返回",
  "projectRoot": "包含已确认映射的项目绝对路径",
  "operations": [
    { "op": "update", "nodeId": "真实文字ID", "props": { "text": "前往会话" } },
    { "op": "clone", "key": "taskList", "sourceId": "已有表格的真实ID", "parentId": "目标容器ID", "props": { "name": "AI任务记录", "x": 40, "y": 120 } },
    { "op": "instance", "key": "button", "componentId": "已映射的真实组件ID", "semantic": "button", "parentId": "目标容器ID", "props": { "x": 160, "y": 24 } }
  ]
}
```

每个新节点有唯一 key；同批后续操作可以用 `$key` 引用它。每次调用间用返回的 `created` 中真实 ID，不跨批沿用 `$key`。

分区可用 insert 的 section，已有同页画板用 place-in-section 指定 nodeId、parentId 和分区内 x/y，保留画板 ID。宿主缺少对应原生能力时使用编辑器。其余支持的 insert kind 为 frame、text、rectangle；支持 props 包括 name、text、x/y、width/height、visible、opacity、fill/stroke（六位HEX）、strokeWeight、cornerRadius、fontName（family/style）、fontSize、textAutoResize、textAlignHorizontal、layoutMode、paddingLeft/Right/Top/Bottom、itemSpacing、clipsContent。

自动布局会重新计算子节点位置或尺寸。先读取布局模式，优先调整容器布局属性；明确尺寸可能被 native 自动布局覆盖。写后实际值不匹配会判为失败并尝试恢复，不返回虚假成功。原有混合字体文字需保留样式；不支持的混合样式更新应改为新建单独文字层并隐藏旧层，且仅在需求允许时进行。

基础文字默认 Noto Sans SC，若公司规范指定其他字体，先在 Pixso 确认可用再指定 fontName。截图检查后再报告交付。

项目映射操作 `op:"instance"` 必须提供 projectRoot 和 semantic，服务会核对配置中的设计文档名、组件ID与真实组件名。缺少映射时拒绝该操作。已有组件主定义只读。混合字体范围参与快照比较，不直接改写混合样式文字。
