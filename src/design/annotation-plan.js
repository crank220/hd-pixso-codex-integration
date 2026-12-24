import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { indexLayers } from './visual-review.js';

export const standardName = 'UI/UX设计标注系统';
export const requiredPages = ['关于系统', '使用说明', '控件'];
const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

// 只缓存计划和已验证分区的摘要。重新绑定仍需独立取得画布权限、规范和参考。
export class DraftStore {
  constructor(directory = join(tmpdir(), 'hd-design-drafts-v1')) {
    this.directory = directory;
    this.memory = new Map();
  }

  key(scope) {
    const [fileKey] = JSON.parse(scope.documentIdentity);
    return hash([fileKey || scope.documentIdentity, scope.pageId]);
  }

  read(scope) {
    const key = this.key(scope);
    if (!this.directory) return structuredClone(this.memory.get(key));
    try {
      return JSON.parse(readFileSync(join(this.directory, key + '.json'), 'utf8'));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }

  save(scope, plan) {
    const key = this.key(scope);
    if (!this.directory) {
      if (plan) this.memory.set(key, structuredClone(plan));
      else this.memory.delete(key);
      return;
    }
    mkdirSync(this.directory, { recursive: true, mode: 0o700 });
    const path = join(this.directory, key + '.json');
    if (!plan) return unlinkSync(path);
    const temp = path + '.' + randomUUID();
    writeFileSync(temp, JSON.stringify(plan), { mode: 0o600, flag: 'wx' });
    renameSync(temp, path);
  }
}

export function standardPage(value) {
  const { node, texts, components } = value;
  const topics = [];
  if (node.name === '使用说明') {
    for (const { id, text } of texts) {
      const title = text.trim();
      if (/^I/.test(id) || /^(使用说明|使用演示)[:：]$/.test(title)) continue;
      if (/^[^：:\n]{2,25}[：:]$/.test(title) || title === '样式承载')
        topics.push({ id, name: title });
    }
  }
  if (node.name === '控件') {
    for (const { id, name } of components) topics.push({ id, name });
  }
  if (!topics.length) topics.push({ id: node.id, name: node.name });
  return {
    nodeId: node.id,
    readAt: new Date().toISOString(),
    fingerprint: hash([node.id, texts, components]),
    topics,
    sources: [node.id, ...texts.map((t) => t.id), ...components.map((c) => c.id)],
  };
}

export function standardVersion(receipt) {
  const missing = requiredPages.filter((name) => !receipt?.pages[name]);
  if (missing.length) throw Error('DRAFT_STANDARDS_REQUIRED: ' + missing.join('、'));
  return hash([receipt.fileKey, ...requiredPages.map((name) => receipt.pages[name].fingerprint)]);
}

// 按步骤核对目标子树，避免追加相邻画板时误废弃已经通过的结果。
function stepSignature(node) {
  return node && !node.hidden ? hash(node.node) : null;
}

export function nextStep(module, section) {
  const nodes = section && indexLayers(section);
  return module.drawingSteps?.find((step) => {
    const proof = step.proof;
    return (
      proof?.outcome !== 'accepted' || proof.signature !== stepSignature(nodes?.get(proof.nodeId))
    );
  });
}

// 只根据执行者核实的可用性排序。漏查不能当作不可用，也不从“只读”推断复制权限。
const reuseLabels = {
  component: 'Pixso 原生组件',
  layers: 'Pixso 可编辑图层',
  system: '实际系统 UI 还原',
  design: '按项目规范补齐',
};

function reuseMethod(reuse) {
  for (const key of ['component', 'layers', 'system']) {
    if (reuse[key] === 'available') return key;
    if (!['unavailable', 'excluded'].includes(reuse[key]))
      throw Error('REUSE_CHECK_REQUIRED: ' + reuseLabels[key]);
  }
  return 'design';
}

export function recordCheckpoint(plan, tree, input) {
  if (tree.id !== plan.rootId) throw Error('DRAFT_SCOPE_REQUIRED: ' + plan.rootId);
  const module = currentModule(plan, tree);
  const section = indexLayers(tree).get(input.sectionId);
  if (!module || module.sectionId !== input.sectionId || !section || section.hidden)
    throw Error('DRAFT_MODULE_SCOPE');
  const step = nextStep(module, section.node);
  if (!step || step.id !== input.stepId) throw Error('DRAFT_STEP_REQUIRED');
  if (input.reference.nodeId !== step.referenceNodeId) throw Error('STEP_REFERENCE_MISMATCH');
  const signature = stepSignature(indexLayers(section.node).get(input.nodeId));
  if (!signature) throw Error('STEP_NODE_REQUIRED');
  const { nodeId, referenceShot, standardShot, resultShot, observed, outcome, expectedRevision } =
    input;
  if (new Set([referenceShot, standardShot, resultShot]).size !== 3)
    throw Error('STEP_SCREENSHOTS_REQUIRED');
  if (input.reuse) {
    reuseMethod(input.reuse);
    step.reuse = input.reuse;
  }
  step.proof = {
    nodeId,
    ...(input.provider && { provider: input.provider }),
    signature,
    referenceShot,
    standardShot,
    resultShot,
    observed,
    outcome,
    revision: expectedRevision,
  };
  if (outcome === 'correct')
    step.corrections = [...(step.corrections ?? []), { resultShot, observed }].slice(-5);
  delete module.review;
}

function validateFlow(module) {
  const steps = module.drawingSteps;
  // 兼容整份沿用旧格式的计划。新流程中每个结果都要能追溯到入口。
  if (!module.goal && !steps.some((step) => step.flow)) return;
  const seen = new Set();
  for (const [i, { id, flow }] of steps.entries()) {
    if (!flow) throw Error('STEP_FLOW_REQUIRED: ' + module.name + ' / ' + id);
    if (flow.feature !== module.name)
      throw Error(
        'DRAFT_FEATURE_MISMATCH: ' +
          id +
          ' 属于 ' +
          (flow.feature || '未声明功能') +
          '，当前分区为 ' +
          module.name +
          '。按独立功能拆分 modules，分别登记入口和步骤。',
      );
    if (i === 0) {
      if (flow.from || flow.path !== 'main') throw Error('FLOW_ENTRY_REQUIRED: ' + id);
    } else {
      if (!seen.has(flow.from)) throw Error('FLOW_SOURCE_REQUIRED: ' + id);
      const previous = steps[i - 1];
      if (flow.path === 'main' && (previous.flow.path !== 'main' || flow.from !== previous.id))
        throw Error('FLOW_MAIN_SEQUENCE: ' + id + ' 先完成主线，同源的其他结果请用 branch');
    }
    seen.add(id);
  }
}

// 只组合需求提供的事实，不能自行补充业务限制或失败文案。
export function guideText({ condition, trigger, result, exception, recovery }) {
  const clause = (text) => text?.trim().replace(/[，。；、]+$/u, '');
  const sentence = (parts) => parts.filter(Boolean).map(clause).join('，') + '。';
  return [
    sentence([condition, trigger, result]),
    ...(exception || recovery ? [sentence([exception, recovery])] : []),
  ].join('\n');
}

export function makePlan(scope, modules, rules, receipt, previous) {
  const version = standardVersion(receipt);
  const names = new Set(modules.map((m) => m.name));
  if (names.size !== modules.length) throw Error('DUPLICATE_MODULE');
  if (
    previous &&
    (scope.rootId !== previous.rootId ||
      previous.modules.some((m, i) => m.sectionId && m.name !== modules[i]?.name))
  )
    throw Error('DRAFT_MODULE_CONFLICT: retain existing sections and their order');
  if (!rules?.length) throw Error('ANNOTATION_PLAN_REQUIRED');
  const sources = new Set(requiredPages.flatMap((name) => receipt.pages[name].sources));
  const covered = new Set();
  const ids = new Set();
  for (const rule of rules) {
    if (
      rule.guide &&
      (rule.check !== 'note' ||
        !rule.modules.length ||
        rule.guide.trigger === rule.guide.result ||
        (rule.guide.exception && !rule.guide.recovery))
    )
      throw Error('INVALID_NOTE_GUIDE: ' + rule.id + ' 核对触发、结果及异常后的处理方式');
    if (
      ids.has(rule.id) ||
      rule.modules.some((name) => !names.has(name)) ||
      Boolean(rule.skipReason) === Boolean(rule.modules.length) ||
      (rule.modules.length && rule.check === 'note' && !rule.terms?.length && !rule.guide)
    )
      throw Error('INVALID_ANNOTATION_RULE: ' + rule.id);
    ids.add(rule.id);
    for (const id of rule.sourceIds) {
      if (!sources.has(id)) throw Error('UNKNOWN_STANDARD_SOURCE: ' + id);
      covered.add(id);
    }
  }
  const missing = requiredPages
    .flatMap((name) => receipt.pages[name].topics)
    .filter((t) => !covered.has(t.id));
  if (missing.length) throw Error('UNCOVERED_STANDARD_TOPICS: ' + JSON.stringify(missing));
  const planned = modules.map((m, i) => {
    if (!rules.some((r) => r.check === 'note' && r.modules.includes(m.name)))
      throw Error('MODULE_NOTE_RULE_REQUIRED: ' + m.name);
    const applicable = new Set(rules.filter((r) => r.modules.includes(m.name)).map((r) => r.id));
    const native = rules.filter((r) => r.modules.includes(m.name) && r.check === 'native');
    const old = previous?.modules[i];
    if (
      old?.sectionId &&
      previous.rules.some(
        (r) =>
          r.check === 'native' && r.modules.includes(m.name) && !native.some((n) => n.id === r.id),
      )
    )
      throw Error('DRAFT_MODULE_CONFLICT: retain native annotation tasks for ' + m.name);
    if (
      native.some((r) => !r.category || !r.terms?.length) ||
      (native.length && m.nativeSkipReason)
    )
      throw Error('INVALID_NATIVE_RULE: ' + m.name);
    const steps = m.drawingSteps;
    if (!steps?.length || new Set(steps.map((step) => step.id)).size !== steps.length)
      throw Error('DRAFT_STEPS_REQUIRED: ' + m.name);
    validateFlow(m);
    for (const step of steps) if (step.reuse) reuseMethod(step.reuse);
    const linked = new Set(steps.flatMap((step) => step.ruleIds));
    if (
      [...linked].some((id) => !applicable.has(id)) ||
      [...applicable].some((id) => !linked.has(id))
    )
      throw Error('STEP_RULE_MISMATCH: ' + m.name);
    return {
      ...m,
      sectionId: old?.sectionId,
      ...(old?.pendingConnectors && { pendingConnectors: old.pendingConnectors }),
    };
  });
  return {
    rootId: scope.rootId,
    version,
    modules: planned,
    rules: rules.map((r) => (r.guide ? { ...r, body: guideText(r.guide) } : r)),
  };
}

// 重新读取时按分区判断手工修改；后续分区新增不会让先前的截图结论失效。
export function currentModule(plan, tree) {
  const nodes = tree.id === plan.rootId ? indexLayers(tree) : null;
  const pending = plan.modules.filter(
    (m) => !m.review || (nodes && hash(nodes.get(m.sectionId)?.node ?? null) !== m.review),
  );
  // 连线待修的分区仍未验收。其他模块完成后自动回到它，手改后也需重新核对。
  return pending.find((m) => !m.deferred && !m.pendingConnectors) ?? pending[0];
}

export function progress(plan, tree) {
  if (!plan) return {};
  const active = currentModule(plan, tree);
  const nodes = tree.id === plan.rootId ? indexLayers(tree) : null;
  const section = nodes?.get(active?.sectionId)?.node;
  const currentStep = active && nodes ? (nextStep(active, section) ?? null) : null;
  const source = currentStep?.flow?.from
    ? active.drawingSteps.find((s) => s.id === currentStep.flow.from)
    : undefined;
  const needsOutline = plan.modules.some((m) => !m.drawingSteps?.length);
  return {
    annotationPlan: {
      rootId: plan.rootId,
      current: active?.name ?? null,
      needsOutline,
      currentStep,
      ...(currentStep?.flow && { connectorHint: connectorHint(currentStep.flow) }),
      ...(currentStep?.reuse && { reuseMethod: reuseMethod(currentStep.reuse) }),
      ...(source && {
        flowSource: { id: source.id, result: source.flow.result, nodeId: source.proof.nodeId },
      }),
      modules: plan.modules.map((m) => ({
        name: m.name,
        sectionId: m.sectionId,
        ...(m.pendingConnectors && { pendingConnectors: m.pendingConnectors }),
        ...(m.deferred && { deferred: m.deferred }),
        checklist: {
          steps: m.drawingSteps?.map((step) => ({
            id: step.id,
            checked: Boolean(
              nodes &&
                step.proof?.outcome === 'accepted' &&
                step.proof.signature === stepSignature(nodes.get(step.proof.nodeId)),
            ),
          })),
          connectors: plannedLinks(m).map(({ id, flow }) => ({
            stepId: id,
            from: flow.from,
            trigger: flow.trigger,
          })),
          native: plan.rules
            .filter((r) => r.check === 'native' && r.modules.includes(m.name))
            .map((r) => r.id),
          nativeSkipReason: m.nativeSkipReason,
        },
        reviewed:
          Boolean(m.review) &&
          (nodes ? hash(nodes.get(m.sectionId)?.node ?? null) === m.review : m !== active),
      })),
      rules: active ? plan.rules.filter((r) => r.modules.includes(active.name)) : plan.rules,
    },
  };
}

const views = { page: '完整画面', overlay: '原页蒙层', inline: '就地展示' };

function connectorHint(flow) {
  if (!flow.from) return '模块入口，跨模块跳转另核对。';
  if (flow.view === 'inline') return '就近展示局部变化，只写旁注，不连线。';
  if (flow.view === 'overlay')
    return '打开独立弹窗画板只画去线，标 opensOverlay。确定、取消或关闭回原页只写旁注，不画回线。';
  return '仅从真实入口连向独立结果画板。';
}

function flowOverview(module) {
  if (!module.drawingSteps?.[0]?.flow) return [];
  const lines = ['', '### 用户操作流程', ''];
  const results = new Map();
  for (const { id, flow } of module.drawingSteps) {
    const origin = flow.from ? results.get(flow.from) : module.entry;
    const path = flow.path === 'main' ? '主线' : '分支';
    lines.push(
      `- ${path} · ${origin} → ${flow.trigger} → ${flow.result}（${id}，${views[flow.view]}）`,
    );
    lines.push('  - ' + connectorHint(flow));
    if (flow.recovery) lines.push('  - 恢复说明 · ' + flow.recovery);
    results.set(id, flow.result + '（' + id + '）');
  }
  lines.push(
    '',
    '主线从左向右，分支在来源画面下方展开，同级对齐。局部变化贴近触发控件，预留旁注和走线空间。',
    '',
  );
  return lines;
}

export function executionMarkdown(plan, tree) {
  const lines = ['# 设计执行说明书', '', '目标范围 ' + plan.rootId, '规范版本 ' + plan.version];
  lines.push('', '## 首稿分区清单', '');
  lines.push(
    '复用顺序按 Pixso 原生组件 → 可编辑图层 → 授权系统 UI 实测还原 → 项目规范补齐。只采用同端、同用途、同状态的来源。',
    '',
  );
  for (const m of plan.modules) {
    lines.push(
      '- ' +
        m.name +
        '「hd-design」 · ' +
        m.entry +
        ' · ' +
        (m.drawingSteps ?? []).map((step) => step.id).join('、'),
    );
  }
  lines.push(
    '',
    '逐项核对需求中的独立入口。每个功能单独建立原生 SECTION，画板与旁注同属该分区。预留标题、旁注和走线空间。',
    '逐项核对字段限制和素材范围的依据。用 textChecks 比对计数和提示。缩小检查标题与路径，原尺寸核对表单、素材比例、工具栏及异常反馈。',
    '排版前标明真实入口、结果方位和分支留白。主线先行，能水平或垂直直达就按入口投影，冲突时调整旁注或结果位置。用 routing 规划，按样线核对实际线型和折点。',
  );
  const nodes = indexLayers(tree);
  for (const m of plan.modules) {
    lines.push(
      '',
      '## ' + m.name,
      ...(m.goal ? ['用户目标 ' + m.goal] : []),
      '入口 ' + m.entry,
      '应画去线 ' +
        (plannedLinks(m)
          .map((s) => s.flow.from + ' → ' + s.id)
          .join('、') || '无模块内独立跳转'),
      '原生注释 ' +
        (m.nativeSkipReason ||
          plan.rules
            .filter((r) => r.check === 'native' && r.modules.includes(m.name))
            .map((r) => r.id + ' ' + r.category + ' ' + r.requirement)
            .join('、') ||
          '旧计划，核对适用性'),
      ...(m.deferred
        ? ['待回补 ' + m.deferred.reason + ' · ' + m.deferred.issues.map((x) => x.rule).join('、')]
        : []),
      ...flowOverview(m),
      '字段 ' + m.fields.join('、'),
      '操作 ' + (m.actions ?? []).join('、'),
      '状态 ' + (m.states ?? []).join('、'),
    );
    const section = nodes.get(m.sectionId)?.node;
    const children = section && indexLayers(section);
    for (const step of m.drawingSteps ?? []) {
      const p = step.proof;
      const status = !p
        ? '待绘制'
        : p.outcome === 'correct'
          ? '待修正'
          : stepSignature(children?.get(p.nodeId)) === p.signature
            ? '已对照'
            : '需复查';
      lines.push(
        '',
        '### ' + step.id + ' · ' + step.requirement + '（' + status + '）',
        '- 参考节点 ' + step.referenceNodeId + '，工具 ' + step.tool,
        ...(step.reuse
          ? ['- 复用方式 ' + reuseLabels[reuseMethod(step.reuse)] + ' · ' + step.reuse.evidence]
          : []),
        '- 画法 ' + step.draw,
        '- 标注 ' + step.annotation,
        '- 产品提示 ' + step.prompt,
        '- 验收 ' + step.acceptance,
      );
      for (const rule of plan.rules.filter((r) => step.ruleIds.includes(r.id)))
        lines.push(
          '- 规范 ' +
            rule.id +
            '（' +
            rule.sourceIds.join('、') +
            '）' +
            rule.when +
            ' → ' +
            rule.requirement,
          ...(rule.body ? ['- 旁注正文 · ' + rule.body.replaceAll('\n', '\n  ')] : []),
        );
      for (const issue of step.corrections ?? [])
        lines.push('- 修正记录 ' + issue.resultShot + ' · ' + issue.observed);
      if (p)
        lines.push(
          '- 参考图 ' + p.referenceShot,
          ...(p.provider ? ['- 核验工具 ' + p.provider] : []),
          '- 规范示例 ' + p.standardShot,
          '- 结果图 ' + p.resultShot + '（节点 ' + p.nodeId + '）',
          '- 观察 ' + p.observed,
        );
    }
  }
  return lines.join('\n');
}

function checkTitle(name, module, modules) {
  const title = (name || '').replace('「hd-design」', '').trim();
  if (
    !title.includes(module.name) ||
    modules.some(
      (other) =>
        other !== module && !module.name.includes(other.name) && title.includes(other.name),
    )
  )
    throw Error('IA_DRIFT: expected one section for ' + module.name);
}

export function checkBatch(plan, s, operations, stepId) {
  const module = currentModule(plan, s.tree);
  if (!module) throw Error('DRAFT_REVIEWED: run delivery review or revise the outline');
  const nodes = indexLayers(s.tree);
  const inside = new Set();
  const sectionId = module.sectionId;
  if (!module.drawingSteps?.length) throw Error('DRAFT_STEPS_REQUIRED: refresh outline');
  if (s.tree.id !== plan.rootId) throw Error('DRAFT_SCOPE_REQUIRED: ' + plan.rootId);
  const step = nextStep(module, nodes.get(sectionId)?.node);
  if (step && step.id !== stepId) throw Error('DRAFT_STEP_REQUIRED: ' + step.id);
  const sections = operations.filter((op) => op.op === 'insert' && op.kind === 'section');
  if (sections.length !== (sectionId ? 0 : 1))
    throw Error('DRAFT_REPRESENTATIVE_REQUIRED: ' + module.name);
  if (sectionId) {
    const root = nodes.get(sectionId)?.node;
    if (root) for (const id of indexLayers(root).keys()) inside.add(id);
    else if (s.ancestors?.includes(sectionId)) for (const id of nodes.keys()) inside.add(id);
    else throw Error('DRAFT_SCOPE_REQUIRED: ' + sectionId);
  }
  for (const op of operations) {
    if (op === sections[0]) {
      checkTitle(op.props.name, module, plan.modules);
      if (op.parentId !== plan.rootId) throw Error('DRAFT_SCOPE_REQUIRED: ' + plan.rootId);
    } else {
      const target = op.parentId ?? op.nodeId;
      if (!inside.has(target)) throw Error('DRAFT_MODULE_SCOPE: ' + module.name);
      if (op.nodeId === sectionId && op.props?.name)
        checkTitle(op.props.name, module, plan.modules);
      if (op.op === 'clone' && nodes.get(op.sourceId)?.node.type === 'SECTION')
        throw Error('DRAFT_SECTION_CLONE');
      if (
        op.op === 'place-in-section' &&
        plan.modules.some(
          (m) =>
            m !== module &&
            m.sectionId &&
            indexLayers(nodes.get(m.sectionId)?.node ?? {}).has(op.nodeId),
        )
      )
        throw Error('DRAFT_MODULE_SCOPE: ' + module.name);
    }
    if (op.key) inside.add('$' + op.key);
  }
  return { module, section: sections[0] };
}

function plannedLinks(module) {
  return (module.drawingSteps ?? []).filter((s) => s.flow?.from && s.flow.view !== 'inline');
}
function checkLinks(module, children, coveredBoards, visual, issues) {
  function board(id) {
    let item = children.get(id);
    while (item && !item.hidden) {
      if (coveredBoards.has(item.node.id)) return item.node.id;
      item = children.get(item.node.parentId);
    }
  }
  const proofBoard = (id) => board(module.drawingSteps.find((s) => s.id === id)?.proof?.nodeId);
  const used = new Set();
  for (const { id, flow } of plannedLinks(module)) {
    const from = proofBoard(flow.from),
      to = proofBoard(id);
    if (!from || !to || from === to) {
      issues.push({ rule: 'flow-board-required', sectionId: module.sectionId, stepId: id });
      continue;
    }
    const link = visual.steps?.find(
      (s) =>
        !used.has(s) &&
        board(s.from) === from &&
        board(s.to) === to &&
        Boolean(s.opensOverlay) === (flow.view === 'overlay'),
    );
    if (link) used.add(link);
    else
      issues.push({
        rule: 'flow-connector-required',
        sectionId: module.sectionId,
        stepId: id,
        sourceBoard: from,
        targetBoard: to,
      });
  }
}
export function reviewPlan(plan, tree, visual, delivery, revision) {
  if (tree.id !== plan.rootId) throw Error('DRAFT_SCOPE_REQUIRED: ' + plan.rootId);
  const current = currentModule(plan, tree);
  const modules = delivery || !current ? plan.modules : [current];
  const nodes = indexLayers(tree);
  const issues = [];
  const reviews = [];
  for (const module of modules) {
    const sectionId = module.sectionId;
    const layout = visual?.modules?.find((m) => m.sectionId === sectionId);
    const section = nodes.get(sectionId)?.node;
    if (
      !section ||
      !layout ||
      !visual.representatives.includes(sectionId) ||
      !layout.boards.some((b) => b.noteIds.length)
    )
      throw Error('DRAFT_REPRESENTATIVE_REQUIRED: ' + module.name);
    if (!module.drawingSteps?.length) throw Error('DRAFT_STEPS_REQUIRED: refresh outline');
    const pending = nextStep(module, section);
    if (pending) issues.push({ rule: 'step-review-required', sectionId, stepId: pending.id });
    // 暂缓的步骤不能通过在下一次审计中省略 steps 消失。
    for (const { from, to } of module.pendingConnectors ?? []) {
      if (!visual.steps?.some((s) => s.from === from && s.to === to && s.connectorId))
        issues.push({ rule: 'pending-connector-required', sectionId, from, to });
    }
    checkTitle(section.name, module, plan.modules);
    const children = indexLayers(section);
    const notes = new Set(layout.boards.flatMap((b) => b.noteIds));
    const coveredBoards = new Set(layout.boards.map((b) => b.boardId));
    for (const board of section.children || []) {
      if (
        board.type === 'FRAME' &&
        !children.get(board.id)?.hidden &&
        !coveredBoards.has(board.id) &&
        children.has(board.id)
      )
        issues.push({ rule: 'unregistered-module-board', sectionId, boardId: board.id });
    }
    checkLinks(module, children, coveredBoards, visual, issues);
    const usedSteps = new Set();
    for (const rule of plan.rules.filter((r) => r.modules.includes(module.name))) {
      if (rule.check === 'native') {
        const report = visual.nativeAnnotations?.find(
          (a) => a.sectionId === sectionId && a.ruleId === rule.id,
        );
        const target = children.get(report?.controlId);
        let parent = children.get(target?.node.parentId);
        while (parent && !coveredBoards.has(parent.node.id))
          parent = children.get(parent.node.parentId);
        if (
          !report ||
          !target ||
          target.hidden ||
          !parent ||
          target.node.type === 'CONNECTOR' ||
          !revision ||
          report.revision !== revision ||
          report.category !== rule.category ||
          !report.reopenedShot?.trim() ||
          !report.refreshedShot?.trim() ||
          report.reopenedShot === report.refreshedShot ||
          !rule.terms.every((term) => report.text?.includes(term))
        )
          issues.push({
            rule: 'native-annotation-required',
            sectionId,
            ruleId: rule.id,
            controlId: report?.controlId,
            requirement: rule.requirement,
          });
        continue;
      }
      const proof = visual.ruleEvidence?.find(
        (p) => p.ruleId === rule.id && p.sectionId === sectionId,
      );
      const node = children.get(proof?.nodeId);
      let valid = node && !node.hidden;
      if (valid && rule.check === 'note') {
        const body = [...indexLayers(node.node).values()]
          .filter(
            (n) => !n.hidden && n.node.type === 'TEXT' && !/^【.*】$/.test(n.node.characters || ''),
          )
          .map((n) => n.node.characters || '')
          .join('\n');
        valid = notes.has(proof.nodeId) && (rule.terms ?? []).every((term) => body.includes(term));
        if (rule.guide) {
          const board = layout.boards.find((b) => b.noteIds.includes(proof.nodeId));
          const control = children.get(proof.controlId);
          let ancestor = control?.node;
          while (ancestor && ancestor.id !== board?.boardId)
            ancestor = children.get(ancestor.parentId)?.node;
          if (
            !board ||
            !ancestor ||
            control.hidden ||
            proof.controlId === board.boardId ||
            control.node.type === 'CONNECTOR'
          )
            issues.push({
              rule: 'note-control-mismatch',
              ruleId: rule.id,
              sectionId,
              controlId: proof.controlId,
              boardId: board?.boardId,
            });
          const compact = (s) => s.replace(/\s+/gu, '');
          if (!compact(body).includes(compact(rule.body)))
            issues.push({
              rule: 'note-guidance-mismatch',
              ruleId: rule.id,
              sectionId,
              nodeId: proof.nodeId,
              expected: rule.body,
            });
        }
      }
      if (valid && rule.check === 'step') {
        valid =
          !usedSteps.has(proof.nodeId) &&
          visual.steps?.some(
            (step) => step.connectorId === proof.nodeId && children.has(step.from),
          );
        usedSteps.add(proof.nodeId);
      }
      if (valid && rule.check === 'state')
        valid = visual.stateGroups?.some((group) =>
          group.states.some((state) => state.nodeId === proof.nodeId),
        );
      if (valid && rule.check === 'visual') valid = Boolean(proof.observed?.trim());
      if (!valid)
        issues.push({
          rule: 'annotation-evidence-required',
          sectionId,
          ruleId: rule.id,
          requirement: rule.requirement,
        });
    }
    reviews.push({ module, signature: hash(section) });
  }
  return { issues, reviews };
}
