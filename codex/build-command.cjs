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
    if (args.some(a => ['--help','--version','-h'].includes(a))) return false;
    if (['cargo','go','dotnet','yarn','pnpm','npm'].includes(exe))
      return args[0] === 'build' || (args[0] === 'run' && args[1] === 'build');
    if (exe === 'cmake') return args.includes('--build');
    if (exe === 'dpkg-deb') return args.includes('--build') || args.includes('-b');
    return ['make','gmake','ninja','dpkg-buildpackage','debuild','rpmbuild'].includes(exe);
  }
  for (const token of tokens) {
    if (/^(?:&&|\|\||[;\n|&])$/.test(token)) {
      if (builds()) return true;
      words = [];
    } else words.push(token);
  }
  return builds();
}
module.exports = { isBuild };
