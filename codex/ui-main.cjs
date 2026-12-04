;(() => {
  const {ipcMain} = require('electron');
  const fs = require('node:fs/promises');
  const dir = process.env.CODEX_ADAPTIVE_STATUS_DIR;
  ipcMain.handle('codex-adaptive:read-effort', async (event, id) => {
    if (!dir || !event.senderFrame?.url.startsWith('app://-/') ||
        typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) return null;
    try {
      const value = await fs.readFile(require('node:path').join(dir,id),'utf8');
      return /^(none|minimal|low|medium|high|xhigh|max|ultra)$/.test(value) ? value : null;
    } catch { return null; }
  });
})();
