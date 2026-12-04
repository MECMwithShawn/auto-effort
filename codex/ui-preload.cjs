;(() => {
  if (location.protocol !== 'app:' || location.hostname !== '-') return;
  const {contextBridge,ipcRenderer} = require('electron');
  contextBridge.exposeInMainWorld('adaptiveEffort', {read: id => ipcRenderer.invoke('codex-adaptive:read-effort',id)});
})();
