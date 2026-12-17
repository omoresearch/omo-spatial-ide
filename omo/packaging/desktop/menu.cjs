'use strict';
/*
 * r6: the native menu bar of the Omo desktop app (Electron Menu template). Item clicks send a Theia command id to the
 * page, so every item does exactly what the same command does in the IDE.
 *
 * Keys: VS Code's. Where Theia already binds the key in the page (Cmd+S, Cmd+P, Cmd+Shift+P, Cmd+B...), the menu shows
 * it but `registerAccelerator: false` leaves the key to the page, so focus rules (terminal, world, Monaco) keep working.
 * Keys the browser build could not have (Cmd+N, Cmd+W, Cmd+, are Chrome's own) are real native accelerators.
 * Clipboard, undo in text fields, select all and window items use the OS roles.
 */
const { recentLabel } = require('./main-logic.cjs');

function buildMenuTemplate({ platform = process.platform, appName = 'Omo Spatial IDE', recent = [], home = '' } = {}) {
    const mac = platform === 'darwin';
    const cmd = (label, command, accelerator, page = false, extra = {}) => ({ label, command, ...(accelerator ? { accelerator } : {}), ...(page ? { registerAccelerator: false } : {}), ...extra });
    const sep = { type: 'separator' };
    const recentItems = recent.slice(0, 12).map(p => ({ label: recentLabel(p, home), path: p, openRecent: p }));
    const file = { label: 'File', submenu: [
        cmd('New File', 'omo.desktop.newFile', 'CmdOrCtrl+N'),
        cmd('New Folder…', 'file.newFolder', 'Alt+CmdOrCtrl+N'),
        cmd('New Project…', 'omo.desktop.newProject', 'Shift+CmdOrCtrl+N'),
        sep,
        cmd('Open File…', 'workspace:openFile', mac ? undefined : undefined),
        cmd('Open Folder…', 'workspace:openFolder', 'CmdOrCtrl+O'),
        { label: 'Open Recent', submenu: [...recentItems, ...(recentItems.length ? [sep] : []), cmd('More…', 'workspace:openRecent', 'Ctrl+R', true), { label: 'Clear Recently Opened', clearRecent: true }] },
        sep,
        cmd('Save', 'core.save', 'CmdOrCtrl+S', true),
        cmd('Save As…', 'file.saveAs', 'Shift+CmdOrCtrl+S', true),
        cmd('Save All', 'core.saveAll', 'Alt+CmdOrCtrl+S', true),
        sep,
        cmd('Close Editor', 'core.close.tab', 'CmdOrCtrl+W'),
        cmd('Close Folder', 'workspace:close', 'CmdOrCtrl+K F', true),
        ...(mac ? [] : [sep, cmd('Settings…', 'preferences:open', 'CmdOrCtrl+,'), sep, { label: 'Exit', role: 'quit' }])
    ] };
    const edit = { label: 'Edit', submenu: [
        cmd('Undo', 'core.undo', 'CmdOrCtrl+Z', true), cmd('Redo', 'core.redo', 'Shift+CmdOrCtrl+Z', true), sep,
        { role: 'cut' }, { role: 'copy' }, { role: 'paste' }, sep,
        cmd('Find', 'core.find', 'CmdOrCtrl+F', true), cmd('Replace', 'core.replace', 'Alt+CmdOrCtrl+F', true), sep,
        cmd('Find in Files', 'search-in-workspace.open', 'Shift+CmdOrCtrl+F', true)
    ] };
    const selection = { label: 'Selection', submenu: [{ role: 'selectAll' }, cmd('Expand Selection', 'editor.action.smartSelect.expand', 'Ctrl+Shift+Right', true), cmd('Add Cursor Below', 'editor.action.insertCursorBelow', 'Alt+CmdOrCtrl+Down', true)] };
    const view = { label: 'View', submenu: [
        cmd('Command Palette…', 'workbench.action.showCommands', 'Shift+CmdOrCtrl+P', true),
        cmd('Omo Palette…', 'omo.palette', 'CmdOrCtrl+K', true), sep,
        cmd('Explorer', 'workbench.view.explorer', 'Shift+CmdOrCtrl+E', true),
        cmd('Search', 'search-in-workspace.toggle', undefined),
        cmd('Source Control', 'workbench.view.scm', 'Ctrl+Shift+G', true), sep,
        cmd('Toggle Sidebar', 'core.toggle.left.panel', 'CmdOrCtrl+B', true),
        cmd('Toggle Panel', 'core.toggle.bottom.panel', 'CmdOrCtrl+J', true), sep,
        cmd('Stand Up / Sit at Desk', 'omo.toggleSeat', 'Alt+Shift+D', true),
        cmd('Immersive World', 'omo.toggleImmersiveWorld', 'Alt+Shift+G', true), sep,
        { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, sep, { role: 'togglefullscreen' }
    ] };
    const go = { label: 'Go', submenu: [
        cmd('Go to File…', 'file-search.openFile', 'CmdOrCtrl+P', true),
        cmd('Go to Symbol in Workspace…', 'languages.workspace.symbol', 'CmdOrCtrl+T', true),
        cmd('Go to Line…', 'editor.action.gotoLine', 'Ctrl+G', true)
    ] };
    const terminal = { label: 'Terminal', submenu: [
        cmd('New Terminal', 'terminal:new', 'Ctrl+Shift+`'),
        cmd('Toggle Terminal', 'workbench.action.terminal.toggleTerminal', 'Ctrl+`', true)
    ] };
    const windowMenu = { label: 'Window', role: 'windowMenu' };
    const help = { label: 'Help', role: 'help', submenu: [
        cmd('Send Feedback…', 'omo.sendFeedback'),
        { label: 'Show Log', revealLog: true },
        { label: 'Licences and Source', licences: true }
    ] };
    const appMenu = { label: appName, submenu: [
        { role: 'about' }, sep,
        cmd('Settings…', 'preferences:open', 'CmdOrCtrl+,'), sep,
        { role: 'services' }, sep,
        { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, sep,
        { role: 'quit' }
    ] };
    return [...(mac ? [appMenu] : []), file, edit, selection, view, go, terminal, windowMenu, help];
}

/** Turn the template into Electron MenuItemConstructorOptions: wire clicks to the given handlers. */
function bindMenu(template, handlers) {
    const walk = items => items.map(item => {
        const out = { ...item };
        delete out.command; delete out.path; delete out.openRecent; delete out.clearRecent; delete out.revealLog; delete out.licences;
        if (item.command) out.click = () => handlers.command(item.command);
        else if (item.openRecent) out.click = () => handlers.openRecent(item.openRecent);
        else if (item.clearRecent) out.click = () => handlers.clearRecent();
        else if (item.revealLog) out.click = () => handlers.revealLog();
        else if (item.licences) out.click = () => handlers.licences();
        if (Array.isArray(item.submenu)) out.submenu = walk(item.submenu);
        return out;
    });
    return walk(template);
}
module.exports = { buildMenuTemplate, bindMenu };
