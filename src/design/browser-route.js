import { z } from 'zod';

export const browserProvider = z.enum(['ego', 'chrome-devtools', 'codex-browser']);
const capability = z.enum([
  'page',
  'screenshot',
  'dom-css',
  'canvas-drag',
  'tab-switch',
  'native-copy-paste',
]);
const copyCapabilities = ['page', 'screenshot', 'tab-switch', 'native-copy-paste'];
export const connectorCapabilities = ['page', 'canvas-drag', 'screenshot'];
const probe = z
  .object({
    status: z.enum([
      'ready',
      'missing',
      'offline',
      'unsupported',
      'auth',
      'denied',
      'takeover',
      'uncertain-write',
    ]),
    capabilities: z.array(capability).optional(),
  })
  .strict();

export const browserProbes = z.partialRecord(browserProvider, probe);
export const browserRouteSchema = z
  .object({
    required: z.array(capability).min(1).describe('当前操作需要的能力。独立操作分别检测。'),
    requested: z
      .enum([...browserProvider.options, 'mcp-only'])
      .optional()
      .describe('用户限定的工具，不自动替换。'),
    probes: browserProbes.describe(
      '当前任务的实际探测结果。ready 时只列已核实的能力。尚未检查的工具省略。',
    ),
  })
  .strict();

// MCP 无法枚举宿主的兄弟工具。由技能执行只读探测，按当前操作选择，不持久化登录或页面信息。
export function browserRoute({ required, requested, probes }) {
  if (required.includes('canvas-drag'))
    required = [...new Set([...connectorCapabilities, ...required])];
  if (required.includes('native-copy-paste'))
    required = [...new Set([...copyCapabilities, ...required])];
  for (const [provider, result] of Object.entries(probes)) {
    if (['auth', 'denied', 'takeover', 'uncertain-write'].includes(result.status))
      return { action: 'stop', provider, reason: result.status };
  }
  const skipped = [];
  if (requested !== 'mcp-only') {
    for (const provider of requested ? [requested] : browserProvider.options) {
      const result = probes[provider];
      if (!result) return { action: 'probe', provider, skipped };
      if (result.status === 'ready') {
        const missing = required.filter((c) => !result.capabilities?.includes(c));
        if (!missing.length) return { action: 'use', provider, skipped };
        skipped.push({ provider, reason: 'missing-capability', missing });
      } else skipped.push({ provider, reason: result.status });
    }
  }
  return { action: 'mcp-only', skipped, unverified: required };
}
