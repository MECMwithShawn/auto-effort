'use strict';

// Inspect executable positions, so printed examples and file names are ignored.
function isBuild(command, depth = 0) {
  if (typeof command !== 'string' || depth > 2 || command.length > 65536) return false;
  const tokens = command.match(/"(?:\\.|[^"\\])*"|'[^']*'|&&|\|\||[;\n|&]|[^\s;"'|&]+/g) || [];
  let words = [];
  function builds() {
    const args = words.map(w => w.replace(/^(['"])([\s\S]*)\1$/, '$2'));
    while (args.length && (/^[\w]+=/u.test(args[0]) || ['env','command'].includes(args[0]))) args.shift();
    const exe = (args.shift() || '').split('/').pop();
    if (['bash','sh','zsh'].includes(exe) && /^-[a-z]*c$/.test(args[0])) return isBuild(args[1], depth+1);
    if (args.some(a => ['--help','--version','-h','--dry-run'].includes(a))) return false;
    if (['npm', 'pnpm', 'yarn', 'bun'].includes(exe)) {
      while (['--prefix', '-C', '--cwd', '--dir'].includes(args[0])) args.splice(0, 2);
      return (exe !== 'npm' && args[0] === 'build') ||
        (args[0] === 'run' && args[1] === 'build');
    }
    if (['cargo', 'go', 'dotnet'].includes(exe)) return args[0] === 'build';
    if (exe === 'make' || exe === 'gmake') {
      if (args.some(arg => ['-n', '--just-print', '--recon'].includes(arg))) return false;
      const targets = [];
      for (let i = 0; i < args.length; i++) {
        if (['-C', '--directory', '-f', '--file', '--makefile'].includes(args[i])) i++;
        else if (['-j', '--jobs'].includes(args[i]) && /^\d+$/.test(args[i + 1])) i++;
        else if (!args[i].startsWith('-') && !args[i].includes('=')) targets.push(args[i]);
      }
      return !targets.length || targets.some(target => !['clean', 'distclean', 'mostlyclean'].includes(target));
    }
    if (exe === 'cmake') return args.includes('--build');
    if (exe === 'dpkg-deb') return args.includes('--build') || args.includes('-b');
    return ['ninja','dpkg-buildpackage','debuild','rpmbuild'].includes(exe);
  }
  let comment = false;
  for (const token of tokens) {
    if (token === '\n') comment = false;
    if (token.startsWith('#')) comment = true;
    if (comment) continue;
    if (/^(?:&&|\|\||[;\n|&])$/.test(token)) {
      if (builds()) return true;
      words = [];
    } else words.push(token);
  }
  return builds();
}
module.exports = { isBuild };
