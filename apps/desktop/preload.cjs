// Sandboxed preload: the only bridge between the page and the main process.
const { contextBridge, ipcRenderer } = require('electron');

const listen = (channel) => (cb) => {
  const handler = (_event, value) => cb(value);
  ipcRenderer.on(channel, handler);
  return () => ipcRenderer.removeListener(channel, handler);
};
const call = (channel) => (...a) => ipcRenderer.invoke(channel, ...a);

contextBridge.exposeInMainWorld('nearhand', {
  config: call('config'),
  hostStart: call('host:start'),
  hostPadRect: call('host:pad-rect'),
  hostDisplays: call('host:displays'),
  hostDisplay: call('host:display'),
  overlayInk: call('overlay:ink'),
  shotSave: call('shot:save'),
  recStart: call('rec:start'),
  recChunk: call('rec:chunk'),
  recEnd: call('rec:end'),
  savedShow: call('saved:show'),
  viewerStart: call('viewer:start'),
  viewerClipboard: call('viewer:clipboard'),
  allow: call('session:allow'),
  setPerms: call('session:perms'),
  endSession: call('session:end'),
  stop: call('stop'),
  signal: call('signal:send'),
  input: (bytes) => ipcRenderer.send('input', bytes),
  clipWrite: call('clip:write'),
  clipRead: call('clip:read'),
  fileBegin: call('file:begin'),
  fileChunk: call('file:chunk'),
  fileEnd: call('file:end'),
  fileAbort: call('file:abort'),
  fileShow: call('file:show'),
  hashStart: call('hash:start'),
  hashUpdate: call('hash:update'),
  hashEnd: call('hash:end'),
  fullscreen: call('window:fullscreen'),
  onSignal: listen('signal:message'),
  onSignalState: listen('signal:state'),
  onKilled: listen('session:killed'),
  onClip: listen('clip:changed'),
  onInk: listen('ink'),
});
