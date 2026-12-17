'use strict';
/*
 * r6: the page's only door to the desktop shell. Sandboxed preload: no Node, no raw ipcRenderer, a fixed allowlist.
 * window.omoDesktop = { platform, openDialog, saveDialog, newProject, setRecent, info, revealLog, onCommand }.
 */
const { contextBridge, ipcRenderer } = require('electron');
const INVOKE = ['omo:open-dialog', 'omo:save-dialog', 'omo:new-project', 'omo:set-recent', 'omo:info', 'omo:reveal-log'];
const call = (channel, arg) => INVOKE.includes(channel) ? ipcRenderer.invoke(channel, arg) : Promise.reject(new Error('blocked'));
contextBridge.exposeInMainWorld('omoDesktop', Object.freeze({
    platform: process.platform,
    openDialog: options => call('omo:open-dialog', options),
    saveDialog: options => call('omo:save-dialog', options),
    newProject: () => call('omo:new-project'),
    setRecent: list => call('omo:set-recent', Array.isArray(list) ? list.filter(p => typeof p === 'string').slice(0, 20) : []),
    info: () => call('omo:info'),
    revealLog: () => call('omo:reveal-log'),
    onCommand: listener => {
        const handler = (_event, id) => { if (typeof id === 'string' && /^[\w.:-]+$/.test(id)) listener(id); };
        ipcRenderer.on('omo:command', handler);
        return () => ipcRenderer.removeListener('omo:command', handler);
    }
}));
