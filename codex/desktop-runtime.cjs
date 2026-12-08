'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const resources = '/usr/lib/chatgpt/resources';
const installedCli = path.join(resources, 'codex');

function installedBuild(directory = resources) {
  let pkg = {};
  let cliVersion;
  try {
    pkg = JSON.parse(fs.readFileSync(path.join(directory, 'linux-package-metadata.json'), 'utf8')) ?? {};
  } catch {}
  try {
    const output = execFileSync(path.join(directory, 'codex'), ['--version'], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000,
    });
    cliVersion = /^codex-cli (\S+)$/u.exec(output.trim())?.[1];
  } catch {}
  const manifest = require('./desktop-builds.json');
  const supported = pkg.codexAppBrand === manifest.codexAppBrand &&
    pkg.codexBuildFlavor === manifest.codexBuildFlavor &&
    manifest.builds.some(build => build.version === pkg.version && build.cliVersion === cliVersion);
  return { version: pkg.version, cliVersion, supported };
}

function quoteShellArgument(arg) {
  if (arg === '') return "''";
  if (/^[\w@%+=:,./-]+$/u.test(arg)) return arg;
  return ("'" + arg.replace(/'+/gu, quotes => "'\"" + quotes + "\"'") + "'").replace(/^''|''$/gu, '');
}

// The packaged host normally sets these only when starting the stock local CLI.
// Reproduce that build's process environment before handing off to the same CLI.
function restoreBundledGit(env, args, homeDirectory) {
  env.CODEX_APP_RUNTIME_GIT_PATH = path.join(homeDirectory, '.cache', 'codex-runtimes',
    'codex-primary-runtime', 'dependencies', 'bin', 'fallback', 'git');
  restoreGitCredentials(env, args, installedCli);
}

function restoreGitCredentials(env, args, cli) {
  const helperArgs = [cli];
  for (let index = 0; index + 1 < args.length; index++) {
    const value = args[index + 1];
    if ((args[index] === '-c' || args[index] === '--config') &&
        /^(?:chatgpt_base_url|features\.secret_auth_storage)\s*=/u.test(value)) {
      helperArgs.push('-c', value);
    }
  }
  helperArgs.push('git-credential');
  const helper = '!exec ' + helperArgs.map(quoteShellArgument).join(' ');
  let index = Number(env.GIT_CONFIG_COUNT ?? '0');
  if (!Number.isSafeInteger(index) || index < 0) return;
  for (const origin of ['https://chatgpt.com', 'https://chatgpt-staging.com']) {
    const url = origin + '/backend-api/codex/sites/git/';
    const entries = [
      ['credential.' + url + '.helper', ''],
      ['credential.' + url + '.helper', helper],
      ['credential.' + url + '.useHttpPath', 'true'],
      ['http.' + url + '.proactiveAuth', 'auto'],
      ['http.' + url + '.followRedirects', 'false'],
    ];
    for (const [key, value] of entries) {
      env['GIT_CONFIG_KEY_' + index] = key;
      env['GIT_CONFIG_VALUE_' + index] = value;
      index++;
    }
  }
  env.GIT_CONFIG_COUNT = String(index);
}

// This build also omits its bundled-tool launch directories for a custom CLI.
function bundledToolArguments(env, args, homeDirectory, resourceDir = resources, suffix = '') {
  const codexDirectory = env.CODEX_HOME ?? path.join(homeDirectory, '.codex');
  if (env.CODEX_NODE_REPL_PATH?.trim() || !path.isAbsolute(codexDirectory) ||
      args.includes('--plugin-mcp-launch-cwd') || args.includes('--mcp-launch-cwd')) return [];
  let nodeRepl;
  try {
    const runtime = fs.realpathSync(path.join(resourceDir, 'cua_node'));
    nodeRepl = path.join(runtime, 'bin', 'node_repl' + suffix);
    if (!fs.statSync(nodeRepl).isFile()) return [];
  } catch {
    return [];
  }
  return [
    '--plugin-mcp-launch-cwd', 'unified-computer-use@openai-bundled', 'cua_repl', codexDirectory,
    '--mcp-launch-cwd', 'node_repl', nodeRepl, codexDirectory,
    '--mcp-launch-cwd', 'artifact_session', nodeRepl, codexDirectory,
  ];
}

function supportsInstalledBuild() {
  return installedBuild().supported;
}

module.exports = { restoreBundledGit, restoreGitCredentials, bundledToolArguments, supportsInstalledBuild, installedBuild };

if (require.main === module) {
  const [command, ...args] = process.argv.slice(2);
  if (command === '--supports-installed-build' || command === '--check') {
    const build = installedBuild();
    if (command === '--check') {
      console.log(`Desktop ${build.version ?? 'unknown'} | Bundled CLI ${build.cliVersion ?? 'unknown'} | ${build.supported ? 'supported' : 'unsupported'}`);
    }
    process.exitCode = build.supported ? 0 : 1;
  } else if (command !== installedCli) {
    process.exitCode = 2;
  } else if (!supportsInstalledBuild()) {
    // An update may replace the installed package while a desktop is running.
    process.execve(installedCli, [installedCli, ...args], process.env);
  } else {
    const homeDirectory = os.homedir();
    restoreBundledGit(process.env, args, homeDirectory);
    const toolArgs = bundledToolArguments(process.env, args, homeDirectory);
    const { relay } = require('./relay.cjs');
    relay(installedCli, [...args, ...toolArgs, '-c', 'features.step_model_switching=true']).catch(() => {
      process.exitCode = 1;
    });
  }
}
