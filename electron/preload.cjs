const { contextBridge, ipcRenderer, webUtils } = require('electron');

// Expose protected methods that allow the renderer process to use
// the ipcRenderer without exposing the entire object
contextBridge.exposeInMainWorld('electronAPI', {
  preGame: {
    getState: () => ipcRenderer.invoke('pregame:state'),
    signIn: (email, password) => ipcRenderer.invoke('pregame:signIn', email, password),
    signOut: () => ipcRenderer.invoke('pregame:signOut'),
    selectTeam: team => ipcRenderer.invoke('pregame:team', team),
    listGames: page => ipcRenderer.invoke('pregame:games', page),
    getGame: game => ipcRenderer.invoke('pregame:game', game),
  },
  openPreGameFile: () => ipcRenderer.invoke('pregame:file'),
  // File.path was removed in Electron 32; this is the supported replacement.
  getPathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file) || null;
    } catch (err) {
      console.error('getPathForFile error:', err);
      return null;
    }
  },
  openFile: async () => {
    try {
      return await ipcRenderer.invoke('dialog:openFile');
    } catch (err) {
      console.error('openFile error:', err);
      return null;
    }
  },
  saveFile: async (defaultName) => {
    try {
      const result = await ipcRenderer.invoke('dialog:saveFile', defaultName);
      return result;
    } catch (err) {
      console.error('saveFile error:', err);
      return null;
    }
  },

  // FFmpeg export
  getFFmpegVersion: async () => {
    try {
      return await ipcRenderer.invoke('ffmpeg:getVersion');
    } catch (err) {
      console.error('getFFmpegVersion error:', err);
      return null;
    }
  },
  exportVideo: async (options) => {
    try {
      return await ipcRenderer.invoke('ffmpeg:export', options);
    } catch (err) {
      console.error('exportVideo error:', err);
      return { success: false, error: err instanceof Error ? err.message : 'Export failed' };
    }
  },
  registerVideo: async (filePath) => {
    try {
      return await ipcRenderer.invoke('video:register', filePath);
    } catch (err) {
      console.error('registerVideo error:', err);
      return { success: false, error: err instanceof Error ? err.message : 'Register failed' };
    }
  },
  resolveVideoPath: async (videoUrl) => {
    try {
      return await ipcRenderer.invoke('video:resolvePath', videoUrl);
    } catch (err) {
      console.error('resolveVideoPath error:', err);
      return videoUrl;
    }
  },

  // Multi-clip export (see docs/CLIPS_PLAN.md)
  probeVideo: async (filePath) => {
    try {
      return await ipcRenderer.invoke('video:probe', filePath);
    } catch (err) {
      console.error('probeVideo error:', err);
      return { error: err instanceof Error ? err.message : 'Probe failed' };
    }
  },

  // Export folder setting. Choose errors propagate so the export dialog can
  // tell the user why the picker failed.
  requestMicrophone: () => ipcRenderer.invoke('voice:requestMicrophone'),

  getExportFolder: () => ipcRenderer.invoke('settings:getExportFolder'),
  chooseExportFolder: () => ipcRenderer.invoke('settings:chooseExportFolder'),
  resetExportFolder: () => ipcRenderer.invoke('settings:resetExportFolder'),
  // Returns an unsubscribe function so one dialog closing doesn't drop another's listener.
  onExportFolderChanged: (callback) => {
    const listener = (_, info) => callback(info);
    ipcRenderer.on('settings:exportFolderChanged', listener);
    return () => ipcRenderer.removeListener('settings:exportFolderChanged', listener);
  },

  clipEncodeStart: async (options) => {
    try {
      return await ipcRenderer.invoke('clip:encodeStart', options);
    } catch (err) {
      console.error('clipEncodeStart error:', err);
      return { ok: false, error: err instanceof Error ? err.message : 'Encode start failed' };
    }
  },
  clipEncodeAddOverlay: async (jobId, rgba) => {
    try {
      return await ipcRenderer.invoke('clip:encodeAddOverlay', jobId, rgba);
    } catch (err) {
      console.error('clipEncodeAddOverlay error:', err);
      return { ok: false, error: err instanceof Error ? err.message : 'Add overlay failed' };
    }
  },
  clipEncodeRun: async (jobId, payload) => {
    try {
      return await ipcRenderer.invoke('clip:encodeRun', jobId, payload);
    } catch (err) {
      console.error('clipEncodeRun error:', err);
      return { success: false, error: err instanceof Error ? err.message : 'Encode run failed' };
    }
  },
  clipEncodeCancel: async (jobId) => {
    try {
      return await ipcRenderer.invoke('clip:encodeCancel', jobId);
    } catch (err) {
      console.error('clipEncodeCancel error:', err);
    }
  },
  onClipEncodeProgress: (callback) => {
    const listener = (_, progress) => callback(progress);
    ipcRenderer.on('clip:encodeProgress', listener);
    return () => ipcRenderer.removeListener('clip:encodeProgress', listener);
  },
  removeClipEncodeProgressListener: () => {
    ipcRenderer.removeAllListeners('clip:encodeProgress');
  },

  // Highlight reel (see docs/REEL_PLAN.md)
  reelStart: async (options) => {
    try {
      return await ipcRenderer.invoke('reel:start', options);
    } catch (err) {
      console.error('reelStart error:', err);
      return { ok: false, error: err instanceof Error ? err.message : 'Reel start failed' };
    }
  },
  reelAssemble: async (reelId, payload) => {
    try {
      return await ipcRenderer.invoke('reel:assemble', reelId, payload);
    } catch (err) {
      console.error('reelAssemble error:', err);
      return { success: false, error: err instanceof Error ? err.message : 'Reel assemble failed' };
    }
  },
  reelCancel: async (reelId) => {
    try {
      return await ipcRenderer.invoke('reel:cancel', reelId);
    } catch (err) {
      console.error('reelCancel error:', err);
    }
  },
  reelReleasePreview: async (reelId) => {
    try {
      await ipcRenderer.invoke('reel:releasePreview', reelId);
    } catch (err) {
      console.error('reelReleasePreview error:', err);
    }
  },
  createFeedbackFolder: (folder) => ipcRenderer.invoke('feedback:createFolder', folder),
  exportFeedbackSummary: (request) => ipcRenderer.invoke('feedback:summary', request),
  beginProduction: () => ipcRenderer.invoke('production:begin'),
  productionPart: (id) => ipcRenderer.invoke('production:part', id),
  releaseProduction: (id, keep) => ipcRenderer.invoke('production:release', id, keep),
  exportSeasonReel: (request) => ipcRenderer.invoke('season:exportReel', request),
  cancelSeasonReel: (id) => ipcRenderer.invoke('season:cancelReel', id),
  onSeasonReelProgress: (callback) => {
    const listener = (_, progress) => callback(progress);
    ipcRenderer.on('season:reelProgress', listener);
    return () => ipcRenderer.removeListener('season:reelProgress', listener);
  },
  cancelFeedbackSummary: (jobId) => ipcRenderer.invoke('feedback:cancelSummary', jobId),
  onReelProgress: (callback) => {
    ipcRenderer.on('reel:progress', (_, progress) => callback(progress));
  },
  removeReelProgressListener: () => {
    ipcRenderer.removeAllListeners('reel:progress');
  },
  showExportedFile: async (filePath) => {
    try {
      return await ipcRenderer.invoke('shell:showExportedFile', filePath);
    } catch (err) {
      console.error('showExportedFile error:', err);
      return false;
    }
  },

  // Project save/load
  getSourceWaveform: (file, id) => ipcRenderer.invoke('video:waveform', file, id),
  createPlaybackProxy: (file, id) => ipcRenderer.invoke('video:createProxy', file, id),
  cancelMediaPreview: id => ipcRenderer.invoke('video:cancelPreview', id),
  releasePlaybackProxy: id => ipcRenderer.invoke('video:releaseProxy', id),
  seasonProjects: (action, file) => ipcRenderer.invoke('library:projects', action, file),
  seasonGame: (file, locate) => ipcRenderer.invoke('library:game', file, locate),
  reconnectSeasonProject: (id, clipIds) => ipcRenderer.invoke('library:reconnect', id, clipIds),
  recentProjects: () => ipcRenderer.invoke('project:recent'),
  projectHistory: (file, remove) => ipcRenderer.invoke('project:history', file, remove),
  openRecentProject: file => ipcRenderer.invoke('project:openRecent', file),
  previousProject: file => ipcRenderer.invoke('project:previous', file),
  collectProject: (source, content) => ipcRenderer.invoke('project:collect', source, content),
  locateVideo: (file, stored, duration) => ipcRenderer.invoke('project:locate', file, stored, duration),
  onProjectAction: callback => {
    const handler = (_, action) => callback(action);
    ipcRenderer.on('project:action', handler);
    return () => ipcRenderer.removeListener('project:action', handler);
  },
  saveProject: async (defaultName) => {
    try {
      return await ipcRenderer.invoke('dialog:saveProject', defaultName);
    } catch (err) {
      console.error('saveProject error:', err);
      return null;
    }
  },
  loadProject: async () => {
    try {
      return await ipcRenderer.invoke('dialog:loadProject');
    } catch (err) {
      console.error('loadProject error:', err);
      return null;
    }
  },
  writeFile: async (filePath, content) => {
    try {
      return await ipcRenderer.invoke('file:write', filePath, content);
    } catch (err) {
      console.error('writeFile error:', err);
      return { success: false, error: err instanceof Error ? err.message : 'Write failed' };
    }
  },
  readFile: async (filePath) => {
    try {
      return await ipcRenderer.invoke('file:read', filePath);
    } catch (err) {
      console.error('readFile error:', err);
      return { success: false, error: err instanceof Error ? err.message : 'Read failed' };
    }
  },

  readRecoveryDraft: () => ipcRenderer.invoke('project:readRecoveryDraft'),
  writeRecoveryDraft: (content) => ipcRenderer.invoke('project:writeRecoveryDraft', content),
  discardRecoveryDraft: () => ipcRenderer.invoke('project:discardRecoveryDraft'),
  setProjectDirty: (dirty) => ipcRenderer.send('project:setDirty', dirty),
  onProjectCloseRequested: (callback) => {
    const listener = (_, requestId) => callback(requestId);
    ipcRenderer.on('project:closeRequested', listener);
    return () => ipcRenderer.removeListener('project:closeRequested', listener);
  },
  respondToProjectClose: (requestId, allowed) => {
    ipcRenderer.send('project:closeResponse', requestId, allowed);
  },

  // Audience view
  openAudienceView: async () => {
    try {
      return await ipcRenderer.invoke('audience:open');
    } catch (err) {
      console.error('openAudienceView error:', err);
    }
  },
  closeAudienceView: async () => {
    try {
      return await ipcRenderer.invoke('audience:close');
    } catch (err) {
      console.error('closeAudienceView error:', err);
    }
  },
  sendFrameToAudience: (frameData) => {
    ipcRenderer.send('audience:frame', frameData);
  },
  sendLaserPosition: (pos) => {
    ipcRenderer.send('audience:laser', pos);
  },
  onAudienceFrame: (callback) => {
    ipcRenderer.on('audience:frame', (_, frameData) => callback(frameData));
  },
  onAudienceLaser: (callback) => {
    ipcRenderer.on('audience:laser', (_, pos) => callback(pos));
  },
  onAudienceClosed: (callback) => {
    ipcRenderer.on('audience-closed', () => callback());
  },
  onAudienceReady: (callback) => {
    ipcRenderer.on('audience-ready', () => callback());
  },
  removeAudienceFrameListener: () => {
    ipcRenderer.removeAllListeners('audience:frame');
  },
  removeAudienceLaserListener: () => {
    ipcRenderer.removeAllListeners('audience:laser');
  },
  removeAudienceClosedListener: () => {
    ipcRenderer.removeAllListeners('audience-closed');
  },
  removeAudienceReadyListener: () => {
    ipcRenderer.removeAllListeners('audience-ready');
  },

  // Event listeners
  onFileOpened: (callback) => {
    ipcRenderer.on('file-opened', (_, filePath) => {
      callback(filePath);
    });
  },
  onExportClip: (callback) => {
    ipcRenderer.on('export-clip', () => callback());
  },
  showUserGuide: () => ipcRenderer.send('help:guide'),
  onShowShortcuts: (callback) => {
    ipcRenderer.on('show-shortcuts', () => callback());
  },
  onExportProgress: (callback) => {
    ipcRenderer.on('export-progress', (_, progress) => callback(progress));
  },
  onSaveProject: (callback) => {
    ipcRenderer.on('save-project', () => callback());
  },
  onLoadProject: (callback) => {
    ipcRenderer.on('load-project', () => callback());
  },

  // Remove listeners
  removeFileOpenedListener: () => {
    ipcRenderer.removeAllListeners('file-opened');
  },
  removeExportClipListener: () => {
    ipcRenderer.removeAllListeners('export-clip');
  },
  removeShowShortcutsListener: () => {
    ipcRenderer.removeAllListeners('show-shortcuts');
  },
  removeExportProgressListener: () => {
    ipcRenderer.removeAllListeners('export-progress');
  },
  removeSaveProjectListener: () => {
    ipcRenderer.removeAllListeners('save-project');
  },
  removeLoadProjectListener: () => {
    ipcRenderer.removeAllListeners('load-project');
  },

  // Auto-update (see electron/updater.ts)
  onUpdateDownloaded: (callback) => {
    ipcRenderer.on('update:downloaded', (_, info) => callback(info));
  },
  removeUpdateDownloadedListener: () => {
    ipcRenderer.removeAllListeners('update:downloaded');
  },
  installUpdate: () => {
    ipcRenderer.invoke('update:install');
  },
  checkForUpdates: async () => {
    try {
      return await ipcRenderer.invoke('update:check');
    } catch (err) {
      console.error('checkForUpdates error:', err);
      return { status: 'error', message: err instanceof Error ? err.message : 'Update check failed' };
    }
  },
});
