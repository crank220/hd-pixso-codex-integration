// 监听插件源码与技能，保存后刷新独立的 Codex 开发版安装。
import { existsSync, watch, watchFile } from 'node:fs';
import { delimiter, join, resolve, sep } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const watchedDirectories = [
  'src',
  'skills',
  'assets',
  'scripts',
  '.codex-plugin',
  '.agents/plugins',
];
const watchedRootFiles = ['package.json', 'plugin.json', '.mcp.json', 'mcp.json'];
let timer;
let refreshing = false;
let refreshAgain = false;
// 启动时也构建，包含监听器未运行期间保存的代码。
let buildRequired = true;

for (const directory of watchedDirectories) {
  try {
    watch(resolve(root, directory), { recursive: true }, (_event, filename) => {
      const relative = filename ? `${directory}/${filename.toString()}` : directory;
      scheduleRefresh(relative);
    }).on('error', (error) => {
      console.error(`监听 ${directory} 失败：${error.message}`);
      process.exitCode = 1;
    });
  } catch (error) {
    console.error(`无法监听 ${directory}：${error.message}`);
    process.exit(1);
  }
}

for (const file of watchedRootFiles) {
  watchFile(resolve(root, file), { interval: 500 }, (current, previous) => {
    if (current.mtimeMs !== previous.mtimeMs || current.size !== previous.size)
      scheduleRefresh(file);
  });
}

console.log('本地插件自动刷新已启动。保存代码、skill 或插件资源后会自动重建并刷新安装。');
console.log('刷新完成后请新建 Codex 会话以加载 skill 和 MCP 更新。');
console.log(`监听进程 PID：${process.pid}；终端运行时按 Ctrl+C 停止。`);
scheduleRefresh('watcher 启动', true);

function scheduleRefresh(relative, initial = false) {
  if (relative.split(/[\\/]/).includes('__pycache__') || relative.endsWith('.pyc')) return;
  if (relative.includes(`${sep}artifacts${sep}`) || relative.startsWith('artifacts/')) return;
  if (relative.startsWith('src/') || relative.startsWith('scripts/')) buildRequired = true;
  console.log(`检测到变更：${relative}`);
  clearTimeout(timer);
  timer = setTimeout(() => void refresh(initial), 800);
}

async function refresh(initial) {
  if (refreshing) {
    refreshAgain = true;
    return;
  }
  refreshing = true;
  const shouldBuild = buildRequired;
  buildRequired = false;
  try {
    if (shouldBuild) run(process.execPath, ['scripts/build.js']);
    run(process.execPath, ['scripts/prepare-dev-plugin.js']);
    runCodex(['plugin', 'marketplace', 'add', resolve(root, 'artifacts/codex-dev')]);
    runCodex(['plugin', 'add', 'hd-pixso-codex-dev@hd-design-local']);
    console.log(
      `${initial ? '本地开发版初始安装完成' : '本地开发版已自动刷新'}。请新建 Codex 会话，再使用 $hd-design-dev 验证。`,
    );
  } catch (error) {
    if (shouldBuild) buildRequired = true;
    console.error(`本地开发版刷新失败：${error.message}`);
  } finally {
    refreshing = false;
    if (refreshAgain) {
      refreshAgain = false;
      scheduleRefresh('刷新过程中检测到新变更');
    }
  }
}

function run(command, args) {
  const result = spawnSync(command, args, {
    cwd: root,
    encoding: 'utf8',
    windowsHide: true,
  });
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} 退出码 ${result.status}`);
}

function runCodex(args) {
  if (process.platform !== 'win32') return run('codex', args);
  for (const directory of process.env.PATH.split(delimiter)) {
    const cli = join(directory, 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
    if (existsSync(join(directory, 'codex.cmd')) && existsSync(cli))
      return run(process.execPath, [cli, ...args]);
  }
  throw new Error('PATH 中找不到 codex.cmd 及其 CLI 文件');
}
