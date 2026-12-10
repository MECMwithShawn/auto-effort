'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { builds, codexAppBrand, codexBuildFlavor } = require('../desktop-builds.json');

test('the published compatibility table matches the launcher manifest', () => {
  const guide = fs.readFileSync(path.join(__dirname, '../README.md'), 'utf8');
  const rows = [...guide.matchAll(/^\| `(\d+\.\d+\.\d+)` \| `([^`]+)` \|$/gm)];
  assert.deepEqual(rows.map(([, version, cliVersion]) => ({ version, cliVersion })), builds.map(({ version, cliVersion }) => ({ version, cliVersion })));
  const overview = fs.readFileSync(path.join(__dirname, '../../README.md'), 'utf8');
  assert.ok(overview.includes('**' + builds[0].version + '**'));
  assert.ok(overview.includes('**' + builds[0].cliVersion + '**'));
});

test('accepts only listed desktop and bundled CLI pairs for the production package', t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'effort-build-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const metadata = path.join(directory, 'linux-package-metadata.json');
  const cli = path.join(directory, 'codex');
  // Windows cannot execute the Unix fixture. Simulate the version query there;
  // Linux still exercises the real subprocess and executable fixture.
  if (process.platform === 'win32') {
    const childProcess = require('node:child_process');
    t.mock.method(childProcess, 'execFileSync', (command, args) => {
      assert.equal(command, cli);
      assert.deepEqual(args, ['--version']);
      fs.accessSync(command);
      return fs.readFileSync(path.join(directory, 'version'), 'utf8');
    });
  }
  const { installedBuild } = require('../desktop-runtime.cjs');
  // The stub only accepts the read-only version query used by the launcher.
  fs.writeFileSync(cli, '#!/bin/sh\n[ "$1" = --version ] || exit 1\ncat "$(dirname "$0")/version"\n', { mode: 0o700 });
  function install({ version, cliVersion }, overrides = {}) {
    fs.writeFileSync(metadata, JSON.stringify({ version, codexAppBrand, codexBuildFlavor, ...overrides }));
    fs.writeFileSync(path.join(directory, 'version'), 'codex-cli ' + cliVersion + '\n');
    return installedBuild(directory);
  }

  assert.ok(builds.length > 0);
  for (const build of builds) {
    assert.deepEqual(install(build), { version: build.version, cliVersion: build.cliVersion, supported: true });
    assert.equal(install({ ...build, cliVersion: 'unlisted-cli' }).supported, false);
    const otherCli = builds.find(other => other.cliVersion !== build.cliVersion &&
      !builds.some(pair => pair.version === build.version && pair.cliVersion === other.cliVersion));
    if (otherCli) assert.equal(install({ ...build, cliVersion: otherCli.cliVersion }).supported, false);
  }
  const build = builds[0];
  assert.equal(install({ ...build, version: 'unlisted-desktop' }).supported, false);
  assert.equal(install(build, { codexAppBrand: 'unlisted-brand' }).supported, false);
  assert.equal(install(build, { codexBuildFlavor: 'dev' }).supported, false);
  fs.writeFileSync(metadata, 'incomplete package metadata');
  assert.deepEqual(installedBuild(directory), { version: undefined, cliVersion: build.cliVersion, supported: false });
  fs.unlinkSync(cli);
  assert.deepEqual(install(build), { version: build.version, cliVersion: undefined, supported: false });
});
