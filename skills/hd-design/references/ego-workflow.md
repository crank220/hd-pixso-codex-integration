# 从需求生成交互稿 · 浏览器 与 HD Pixso MCP

浏览器选择适用于全部 HD Pixso 设计任务。仅生成有模块交互说明的首稿时使用下方分步计划。已有页面的小改动复核受影响的控件、标注与路径。先核对工具是否有 pixso_checkpoint 和 modules[].drawingSteps，旧版需更新并新开会话。

## 浏览器自动检测

跨文件原生复制按[浏览器原生复制](operations.md#浏览器原生复制)执行。请求 native-copy-paste 时会一并要求 page、screenshot、tab-switch。检查同一工具能否选定两个指定标签、切换画布焦点、发送原生复制粘贴快捷键。Chrome 需核实 list_pages、select_page、press_key 与截图能力，Ego 需检查同一任务空间两个页面及 keyboard.press。只有能调用这些能力才填 ready。不能把普通文本输入当作原生粘贴，也不能仅凭工具存在就宣称 Pixso 格式已保留。权限或账号受限时立即停止。

1. 纯图层读取、写入或预览直接走 HD Pixso MCP。需浏览器时先读用户和项目约束，调用 `pixso_browser_route`。首次可传 `{"required":["page","dom-css","screenshot"],"probes":{}}`，只列当前操作所需的能力。不同操作分开判断，画布拖拽另查 `canvas-drag`。用户指定某工具时传 `requested` 限定该工具，明确不用浏览器时传 `mcp-only`。指定了其他工具时遵循用户指示，不冒用已有名称。
2. 返回 `probe` 时由 Codex 对指定 provider 做下列只读检测。检查会话工具目录及真实连接，不能仅凭工具名称判断。把结果加入本任务的 probes 后再次调用，直到返回 `use`、`mcp-only` 或 `stop`。例如 `{"required":["page"],"probes":{"ego":{"status":"missing"},"chrome-devtools":{"status":"ready","capabilities":["page"]}}}`。MCP 只负责选择，探测与实际操作由执行者完成。不要提交页面正文、凭据或会话信息。
   - `ego`，即 Ego Browser。检查本机技能与命令是否存在。存在则读取 ego-browser 技能并执行 `ego-browser skill`，按指引只读检查任务空间连接。沿用同一目标的任务空间。遵循其接管和结束规则。
   - `chrome-devtools`，即 Chrome DevTools MCP。发现当前会话的工具后用 `list_pages` 验证连接，仅操作授权目标页。按已开放接口用 `take_snapshot`、`get_css_styles` 或只读 `evaluate_script` 测量，用 `take_screenshot` 取内存图。支持按 DOM 元素拖动不能证明可精确拖动画布端点。
   - `codex-browser`，即 Codex 内置浏览器。按当前浏览器工具说明检查可用表面和连接，使用其公开的页面、测量和截图接口。禁止自行启动外部浏览器或改用 Playwright。
3. 已连接填 `ready`，仅登记已核实支持的能力。缺失填 `missing`，无法连接填 `offline`，缺所需操作填 `unsupported` 或在 capabilities 中省略。遇到技术故障简述原因，默认自动切换，无需逐次请求同意。工具或账号变化后重新探测。切换前后核对目标 URL、文件、页面、授权子树和登录身份，不迁移凭据。所有写入串行，切换后重新读取 revision。
4. 用户接管填 `takeover`，登录受限填 `auth`，权限拒绝填 `denied`，写入结果未确认填 `uncertain-write`。遇到这些情况立即停下相关操作，不能通过换工具规避。遵循用户接管指令。写入结果不明时先只读核实，不重复提交。
5. `use` 时使用返回的工具。`mcp-only` 时继续用 HD Pixso MCP 读取参考与规范、绘制、预览和审计。仅使用真实取得的证据，缺少系统实测、画布拖动或截图时明确列为未验证。必需证据不全不得填通过，也不要为迁就降级而取消原验收要求。

## 连线强制恢复

1. 遇到 `NATIVE_BINDING_UNAVAILABLE`、`NATIVE_CONNECTOR_UNAVAILABLE`、`CONNECTOR_READBACK_MISMATCH` 或待修正连线，先检查写入结果。预检明确未写入或 `rollback.verified === true` 时，用原 scopeToken 调用 `pixso_read`。写入不明立即停止相关写入，只读核实。核对最新文件、页、分区、起止节点和已有连线，已存在的线只修复或验证，禁止重复创建或重放整批。
2. 必须调用 `pixso_browser_route`，传 `{"required":["page","canvas-drag","screenshot"],"probes":{}}`，合并实际探测结果及用户限定的 requested。按 probe 逐项检测。Ego 未安装记 missing，直接继续 Chrome DevTools MCP 和 Codex 内置浏览器。断连记 offline，缺少精确拖拽记 unsupported。按操作核实同一工具能控制目标画布、在指定坐标按下、移动、松开并截图。只有 DOM 拖放或能打开网页时不能报 ready。技术失败后先确认画布现状再切换。返回 stop 时停止相关操作。
3. 返回 use 时必须在授权分区用 Pixso 原生连接线工具完成吸附，按[连线规划](annotations.md#连线规划)检查保存后的连线指向。返回 mcp-only 时列出各候选工具不可用的原因、缺线起止节点和未验证项，继续独立工作。
4. 模块暂存后必须回查 pendingConnectors 和 deferred，逐条补验并重新执行模块及正式审计。核对原生连线图层和实际指向，缺线或错连时修正。

## 内存截图

能用页面快照或节点数据确认的内容直接读取。需要看画面时，在内存中查看 `pixso_preview` 返回的图像或可用浏览器的截图。除非用户明确要求保存，原图、裁剪图和缩略图都不写入磁盘。Ego 的 `page.screenshot()` 省略路径也会写入临时目录，改用同一 Ego 页面上的接口。

```js
const { data } = await page.cdp('Page.captureScreenshot', { format: 'png' });
const { createHash } = await import('node:crypto');
const shot = 'sha256:' + createHash('sha256').update(Buffer.from(data, 'base64')).digest('hex');
```

上例只适用于 Ego。其他浏览器与 Pixso 预览用自身接口返回的内存图，能取字节时用同样的摘要算法。只有工具返回图像而无法取字节时，使用可定位的实际工具结果标识、节点和版本，不虚构哈希。查看后释放图像。继续使用页面元素引用前重新获取快照。核验记录只写实际查看过的截图摘要、来源、版本和观察结果，不写图片数据或虚构路径。需要复查时重新取图，无法查看时注明未验证。

## 准备资料与说明书

1. 读取产品文档和已确认决定，写出需求版本、范围、主路径、异常、提示和待定项。逐字段记录必填、默认值、字数及计数单位、素材类型和数量、校验时机与依据。对照输入框计数、选择器筛选、旁注及错误态，发现冲突先确认受影响部分。按[标注规则](annotations.md#标注清单和模块绘制)完整读取三页，排除废稿。不要从示例数据猜上限或扩展可上传类型。
2. 按上方浏览器自动检测规则选择可用工具。用实际截图查看规范演示和同端设计师稿，区分强制要求与参考画法。
3. 按[连接方式](connections.md)用 `pixso_begin({kind:"reference",pageName,rootId})` 绑定参考，可绑定多份。回到授权目标，用 `pixso_begin({initialDraft:true,pageName,rootId})` 绑定。远程分别使用可定位的容器链接。并用浏览器时核实两端文件、页面、分区一致。
4. 按下方方法整理用户操作流程，先[从操作发现设计决策](annotations.md#从操作发现设计决策)。把已确认的差异写入对应步骤的 `annotation` 和 `acceptance`，将模块说明、控件注释和状态分别登记为 `note`、`native`、`state`，用 `ruleIds` 关联步骤。调用 `pixso_outline({scopeToken,modules,rules})`，在会话内查看返回的 `executionMarkdown`，核对路径、字段、状态、提示和规则。默认不另存执行资料。

## 以用户操作流程组织设计稿

1. 先从需求逐条提取独立功能入口。能独立进入且分别维护不同数据的页签各建一个模块，写明用户目标 `goal` 和真实入口 `entry`。例如「数字人管理」下的「问答素材库」「产品清单」各占一个原生 SECTION，公共导航只提供上下文。搜索、编辑、素材弹窗、多选、确认与异常留在所属功能。逐项核对说明书的首稿分区清单，发现漏项或合并时先修正 outline。按画板、标题、旁注和走线的总范围留出分区间隔。
2. 关联分区相邻排列，公共入口只展示一次。主线顺着操作方向排布，同源分支就近放置，避开其他控件和流程线。落笔前在 `draw` 写明相对位置和走线留白。画板标题用「模块名 / 页面或状态」，按有效参考取字号和强调色，缩小仍能区分主标题、模块交互说明与正文。步骤编号只作辅助。分区保留规范要求的署名，去掉调试环境、工具名和无依据的占位信息。
3. 每个场景随画面一起画出触发控件、结果和必要的标注。整页操作方式改变时展示完整画面。弹窗保留来源页真实内容和蒙层，同类状态并排。字段错误、进度和重试就地展示。相邻的局部差异可归在同一步，不为每个状态复制整页。共用规则集中写一次，差异、失败原因和恢复方法贴近控件。
4. 同一对象的多个操作按点击区域分开说明。例如卡片蒙版打开详情，勾选框进入多选，两者都从卡片触发。关闭详情回原列表只记恢复行为。不要把勾选接在详情之后，也不要单独抽一列按钮模拟入口。
5. 先判断[哪些操作需要连线](annotations.md#连线取舍)。同屏确认、上传、校验和反馈用 inline，附局部组件。需独立背景展示的弹窗用 overlay。提交回原表格、取消和关闭不新增步骤或重复画板。真正进入下一页才继续主线。

每个模块按操作顺序登记 `drawingSteps`。新稿每步填写 `flow`，旧计划可原样续作。

| 字段 | 填写要求 |
| --- | --- |
| flow.feature | 先从需求独立入口确定功能名，子步骤沿用所属功能。与模块 name 不一致时重新拆分模块，分别从 main 入口开始。跨功能跳转在整稿 steps 记录真实来源控件和目标画板 |
| id、requirement | 模块内唯一编号、需求条目、触发条件和预期结果 |
| flow.path、flow.from | 首步 main 省略 from，后续 main 接上一主线步骤 ID。主线完成后用 branch，from 指向本模块已登记的实际来源步骤 ID。分支可继续引出分支 |
| flow.trigger、flow.result | 用户操作的具体位置、动作或触发条件，以及用户可见的结果 |
| flow.view、flow.recovery | page 完整画面、overlay 原页蒙层、inline 局部变化。用 recovery 记录刷新、回填、取消或重试后保留的内容，回到原画面不生成回线 |
| referenceNodeId、ruleIds | 已绑定的实际参考节点与本模块规则编号，所有步骤合计覆盖模块全部适用规则 |
| reuse | 涉及已有 UI 的步骤按[复用业务组件](operations.md#复用业务组件)核实并登记。按 component、layers、system 顺序填写 available、unavailable 或 excluded。首个可用项之后可省略。evidence 写明依据和限制，禁止项不访问 |
| draw、tool | 画板排列、组件变体、状态差异、尺寸与间距。工具选 mcp、browser 或 both。旧计划的 ego 表示 Ego Browser |
| annotation | 标记对象、编号、说明正文、连线起止与位置。无标注时说明理由 |
| prompt | 产品内提示与显示时机。没有提示时写明原因，避免把交互旁注写入产品画面 |
| acceptance | 可观察的成功标准、异常恢复与应保留的数据 |

## 逐步绘制和对照

执行顺序为一个模块的画面、旁注、连线、控件注释、截图、审计，然后是下一个模块。首次需要连接线或注释时立即完成一个真实样例并核实，先排查可复用的失败原因。每条 page 或 overlay 去线分别登记来源与独立结果步骤，checkpoint 的 nodeId 必须落在所属画板内。跨画板来源是 inline 时，取该状态所在画板内的实际控件。不得把多个独立画板登记为同一步。

每个需要独立说明的控件在 `rules` 登记 `check:"native"`，按规范选 `category`，用能区分行为的短语填写 `terms`。例如已确认「打开编辑时和提交时分别检查引用」时，检查两次触发时机，单写「文件已删除」仍有遗漏。确实没有适用控件时在模块填写 nativeSkipReason，工具故障不属于业务豁免。

模块审计前从成稿反查，再与 `annotationPlan.modules[].checklist` 对照。首稿发现漏项时保留已有模块顺序、步骤及原生注释任务，更新完整 `pixso_outline`，补画并在实际控件上创建缺失的注释，重开、刷新、读回后按最新版本复验。改稿只处理授权变更及其影响，保留用户手动删除的注释。

保存同组原生注释后，按[展开注释时的避让](annotations.md#展开注释时的避让)检查编辑器实景。用同一视图核对卡片、引线和相邻状态，记录缩放比例及遮挡情况。只读回单条正文无法确认整组可读。发现遮挡时先修正，重新读取最新版本并截图复验，未验证前保留为待核对项。

按 `annotationPlan.reuseMethod` 选择当前步骤的首个可用来源。示例为 `{"component":"unavailable","layers":"unavailable","system":"available","evidence":"无完整实例，原组合不可复制。首页 → 新建投放 → 添加内容 → 素材库，实测五列资源网格"}`。示例值不能代替本次测量。缺项提示 `REUSE_CHECK_REQUIRED` 时核实该项，不默认跳过。

若画到中途才发现复制不可用，先读回确认，再继续查系统。用 `pixso_checkpoint.reuse` 更新本步实际来源，无需重建分区。系统还原时，`referenceNodeId` 和 `reference` 仍指已绑定的有效 Pixso 样式基线（如同端来源页或团队规范控件），不能用网址或虚构节点。用 `referenceShot` 记录系统对应状态截图摘要，`observed` 记录同尺度复核结果。MCP 依据登记信息排序，实际页面、权限和像素差异由执行者用所选浏览器核实。

交互 note 先按[交互旁注正文](annotations.md#交互旁注正文)填写 guide，使用返回的 body。创建步骤线前按[连线取样](annotations.md#连线取样)和[连线规划](annotations.md#连线规划)向 pixso_read 提交本组 connectorStyle 和 routing。创建和审计沿用同一组 styleFrom，浏览器补线也按规范设置虚线间隔和箭头，在当前步骤内处理遮挡，使用同轮预览复核。

1. 从原始范围 pixso_read 取得 annotationPlan.current、currentStep、rules。按 currentStep.flow 和 flowSource 定位来源画面。flowSource.nodeId 指向来源步骤的核对节点。结合 connectorHint 判断是否需要独立跳转，只有去线从真实控件引出。每步动手前用浏览器或 pixso_preview 再看对应参考区域与规范演示，定位对象、标注承载方式和预期效果。查看两张局部截图并分别记录摘要。
2. 使用最新 revision 和 `stepId: currentStep.id` 执行 pixso_patch。首批先建独立 SECTION，名称包含模块名和一次「hd-design」。MCP 记录 sectionId 和控制布局、组件、样式。新建 frame 声明 HORIZONTAL 或 VERTICAL，跨文件模板可沿用来源布局。
3. 有对应能力的浏览器在授权分区实际绘制需要界面操作的部分，如吸附连线、创建注释或调整局部位置。先对照图层位置与所选工具，完成一项再确认。注释保存后重新打开核对关联与正文。MCP 和浏览器串行写入。每次界面修改后回原始范围 pixso_read，核对节点、结果与新版本，未同步时先查现状，避免重复创建。
4. 选当前步骤稳定可见的节点，调用 pixso_preview。接口缺失或无图时用已核实的浏览器实拍。checkpoint.browserPreview 传 provider、fileKey、pageId、nodeId、revision、shot、observed。与外层 provider、nodeId、expectedRevision、resultShot 一致。核实画面内容，不能用节点名称或成功提示替代截图。变更后重读并重新截图。
5. 调用 pixso_checkpoint，provider 填实际核验工具 ego、chrome-devtools、codex-browser 或 mcp-only。传目标 scopeToken、expectedRevision、sectionId、stepId、nodeId，参考 reference 含 scopeToken、revision、nodeId。referenceShot、standardShot、resultShot 分别填写参考、规范和结果截图的摘要。observed 写实际观察。偏差填 `outcome: "correct"`，修正后重新读回、预览和截图。满足要求填 `"accepted"`。在内存中用返回的最新说明书更新进度。MCP 记录摘要和观察结果，图像内容由执行者核对。
6. 每个模块的步骤完成后，重读当前 revision，在 visualReview.representatives 包含 sectionId。模块截图用 pixso_preview 或 visualReview.browserPreviews 同版回执。逐条提交 steps、ruleEvidence、nativeAnnotations 和各状态证据。审计通过后按 current 继续。若所有截图渠道不可用，尚未完成 checkpoint 也可对已有布局做模块审计，保留 step-review-required，禁止伪造检查。

## 验收收尾

- 正式审计通过后，MCP 自动清除该首稿的本地进度缓存。审计失败或中断时保留续作进度，按下方恢复流程继续。
- 在会话内汇总结论。验收结束、回复用户前，逐一检查本次任务实际创建的临时文件。如有临时说明书、核验文档、数据文件或截图及其衍生图，按创建时记录的确切路径清理并确认文件已移除。保留用户指定保存的文件、已有文件和用户编辑过的文件。禁止按目录或扩展名批量删除。
- 按所选工具的指引收尾，只清理本次新建的临时页，保留用户标签。默认只在对话中报告业务、视觉、标注、交互和原生功能的最终结论，列明未验证项和清理失败的文件。仅在用户明确要求时导出指定材料。

## 复测和恢复

- 原生连线待核实时查看 pendingConnectors。注释、截图或局部排版故障先按能力重新尝试，仍无法恢复则在模块 pixso_audit 填 deferReason 写明已试方法、具体问题和恢复条件。核对 modules[].deferred、current 和 currentStep，继续独立模块后自动回到未通过项。重新提交完整证据，漏项仍阻断正式交付。不可借暂存绕过用户接管、权限拒绝、写入不明、规则冲突或范围限制。
- 原生写入失败且 `rollback.verified` 为 true 时，用原令牌执行一次 `pixso_read`，核对已恢复的范围后再继续。恢复未确认时重新绑定核查。连线不支持原生绑定时使用编辑器，禁止重放写入。
- 读取返回 `snapshotWarnings` 时，按节点的 `unreadableFields` 核对字距。字段缺失不代表字距为零。保留原文字图层，可继续编辑其它正常图层。

- 同进程切换连接后重新绑定参考和原目标，检查文件、页面、范围和规范版本。同一草稿可复用三页完整记录，进程重启、缺页、身份或规范变化时重新读取三页。规范变化时按原有分区名称和顺序重新登记计划并复验。令牌、原生复制和预览记录都要重新取得。
