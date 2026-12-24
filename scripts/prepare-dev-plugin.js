// 生成独立的本地市场与开发版，避免调试安装覆盖线上插件。
import { cp, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const output = join(root, 'artifacts', 'codex-dev');
const pluginRoot = join(output, 'plugins', 'hd-pixso-codex-dev');
const marketplaceName = 'hd-design-local';
const pluginName = 'hd-pixso-codex-dev';
const displayName = 'HD Codex + Pixso 本地开发版';
const outputRelative = relative(root, output);
if (outputRelative.startsWith(`..${sep}`) || outputRelative === '..' || !outputRelative) {
  throw new Error('开发版输出目录必须位于当前仓库内');
}

await readFile(join(root, 'dist', 'server.js'));
await rm(output, { recursive: true, force: true });
await mkdir(pluginRoot, { recursive: true });
for (const path of [
  'package.json',
  'plugin.json',
  '.codex-plugin',
  '.mcp.json',
  'mcp.json',
  'dist',
  'skills',
  'assets',
  'LICENSE',
  'THIRD_PARTY_NOTICES.md',
]) {
  await cp(join(root, path), join(pluginRoot, path), {
    recursive: true,
    filter: (path) => !path.split(/[\\/]/).includes('__pycache__') && !path.endsWith('.pyc'),
  });
}
for (const path of ['dist/server.js', 'dist/doctor.js']) {
  const runtime = join(pluginRoot, path);
  const content = await readFile(runtime, 'utf8');
  if (!content.includes('hd-pixso-codex')) throw new Error(`无法区分开发版运行时：${path}`);
  await writeFile(runtime, content.replaceAll('hd-pixso-codex', pluginName));
}

for (const path of ['plugin.json', '.codex-plugin/plugin.json']) {
  const manifest = JSON.parse(await readFile(join(pluginRoot, path), 'utf8'));
  manifest.name = pluginName;
  const ui = manifest.interface || manifest.extensions['com.openai'].interface;
  ui.displayName = displayName;
  ui.shortDescription = '本地源码调试，与线上版独立安装';
  await writeJson(join(pluginRoot, path), manifest);
}
for (const path of ['.mcp.json', 'mcp.json']) {
  const manifest = JSON.parse(await readFile(join(pluginRoot, path), 'utf8'));
  manifest.mcpServers.hd_pixso_dev = manifest.mcpServers.hd_pixso;
  manifest.mcpServers.hd_pixso_dev.command = 'node';
  delete manifest.mcpServers.hd_pixso;
  await writeJson(join(pluginRoot, path), manifest);
}

const skills = [];
for (const entry of await readdir(join(pluginRoot, 'skills'), { withFileTypes: true })) {
  if (!entry.isDirectory()) continue;
  const skillPath = join(pluginRoot, 'skills', entry.name, 'SKILL.md');
  let content;
  try {
    content = await readFile(skillPath, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') continue;
    throw error;
  }
  const frontmatter = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  const name = frontmatter?.[1].match(/^name:\s*([a-z0-9-]+)\s*$/m)?.[1];
  if (!name) throw new Error(`技能缺少有效 name：${skillPath}`);
  const devName = `${name}-dev`;
  content = content.replace(
    frontmatter[0],
    frontmatter[0].replace(/^name:.*$/m, `name: ${devName}`),
  );
  const headerEnd = content.indexOf('---', 3) + 3;
  content = `${content.slice(0, headerEnd)}\n\n本技能为本地开发版，仅在用户明确选择开发版时使用。MCP 工具必须选择 hd_pixso_dev。\n${content.slice(headerEnd)}`;
  await writeFile(skillPath, content);
  await rename(join(pluginRoot, 'skills', entry.name), join(pluginRoot, 'skills', devName));
  skills.push({ name, folder: entry.name, devName });
}
await updateSkillReferences(join(pluginRoot, 'skills'));

// Windows 下正在使用的插件目录可能无法改名。不同开发包独立安装，正式版版本保持不变。
const buildNumber = Date.now();
for (const file of ['package.json', 'plugin.json', '.codex-plugin/plugin.json']) {
  const path = join(pluginRoot, file);
  const manifest = JSON.parse(await readFile(path, 'utf8'));
  const [major, minor, patch] = manifest.version.split('-')[0].split('.');
  manifest.version = `${major}.${minor}.${Number(patch) + 1}-dev.${buildNumber}`;
  await writeJson(path, manifest);
}

await mkdir(join(output, '.agents', 'plugins'), { recursive: true });
await writeJson(join(output, '.agents', 'plugins', 'marketplace.json'), {
  name: marketplaceName,
  interface: { displayName: 'HD 本地开发市场' },
  plugins: [
    {
      name: pluginName,
      source: { source: 'local', path: './plugins/hd-pixso-codex-dev' },
      policy: { installation: 'AVAILABLE', authentication: 'ON_INSTALL' },
      category: 'Creativity',
    },
  ],
});

console.log(`本地开发版已生成：${output}`);
console.log(`codex plugin marketplace add "${output}"`);
console.log(`codex plugin add ${pluginName}@${marketplaceName}`);
console.log(`新建 Codex 会话后调用：${skills.map(({ devName }) => `$${devName}`).join('、')}`);

async function writeJson(path, value) {
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`);
}

async function updateSkillReferences(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      await updateSkillReferences(path);
    } else if (entry.name.endsWith('.md') || entry.name === 'openai.yaml') {
      let content = (await readFile(path, 'utf8')).replace(/\bhd_pixso\b/g, 'hd_pixso_dev');
      for (const { name, folder, devName } of skills) {
        content = content.replace(new RegExp(`\\$${name}(?![a-z0-9-])`, 'g'), `$${devName}`);
        content = content.replaceAll(`skills/${folder}/`, `skills/${devName}/`);
      }
      content = content.replaceAll('HD Codex + Pixso 双向工作流', 'HD Codex + Pixso 本地开发版');
      await writeFile(path, content);
    }
  }
}
