'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { bundledToolArguments, restoreGitCredentials } = require('../desktop-runtime.cjs');

// Only intercept the local newline-delimited protocol. Leave daemon, socket,
// exec-server and utility invocations on the bundled executable.
function isStdioServer(args) {
  let server = false;
  for (let i = 0; i < args.length; i++) {
    const flag = args[i];
    if (['-c', '--config', '--enable', '--disable'].includes(flag)) {
      if (++i >= args.length) return false;
    } else if (/^--(config|enable|disable)=/.test(flag)) continue;
    else if (!server) {
      if (flag !== 'app-server') return false;
      server = true;
    } else if (flag === '--listen') {
      if (args[++i] !== 'stdio://') return false;
    } else if (['--startup-client-info', '--cloud-skills-snapshot', '--code-mode-host'].includes(flag)) {
      if (++i >= args.length) return false;
    } else if (['--mcp-launch-cwd', '--plugin-mcp-launch-cwd'].includes(flag)) {
      i += 3;
      if (i >= args.length) return false;
    } else if (!['--stdio', '--listen=stdio://', '--analytics-default-enabled', '--strict-config'].includes(flag)) {
      return false;
    }
  }
  return server;
}

function main(args) {
  const env = process.env;
  const cli = env.AUTO_EFFORT_CLI;
  const family = env.AUTO_EFFORT_FAMILY;
  const status = env.CODEX_ADAPTIVE_STATUS_DIR;
  const resources = path.dirname(cli);
  delete env.CODEX_CLI_PATH;
  delete env.AUTO_EFFORT_CLI;
  delete env.AUTO_EFFORT_NODE;
  delete env.AUTO_EFFORT_FAMILY;
  env.CODEX_APP_RUNTIME_CLI_PATH = cli;
  const dirs = env.PATH.split(';').filter(d => d.toLowerCase() !== __dirname.toLowerCase());
  if (!dirs.some(d => d.toLowerCase() === resources.toLowerCase())) dirs.push(resources);
  env.PATH = dirs.join(';');
  if (!isStdioServer(args)) {
    const child = spawn(cli, args, { stdio: 'inherit', windowsHide: true });
    child.on('error', () => { process.exitCode = 1; });
    child.on('exit', code => { process.exitCode = code ?? 1; });
    return;
  }
  // The packaged host omits these for a custom CLI. Only restore them for
  // the registered Store package selected by the Windows launcher.
  if (family) {
    env.CODEX_WINDOWS_REGISTERED_CORE = '1';
    env.CODEX_WINDOWS_SANDBOX_PACKAGE_FAMILY = family;
    args.push('-c', 'features.windows_sandbox_service=true');
    restoreGitCredentials(env, args, cli.replaceAll('\\', '/'));
    args.push(...bundledToolArguments(env, args, os.homedir(), resources, '.exe'));
  }
  args.push('-c', 'features.step_model_switching=true');
  const { relay } = require('../relay.cjs');
  return relay(cli, args, {
    onInitialized(serverPid) {
      if (!status) return;
      const info = { pid: process.pid, serverPid, started: new Date().toISOString() };
      fs.writeFileSync(path.join(status, 'connected.json'), JSON.stringify(info));
    },
  });
}

module.exports = { isStdioServer };
if (require.main === module) main(process.argv.slice(2));
