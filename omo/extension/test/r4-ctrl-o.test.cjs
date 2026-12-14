// r4 (persona n1 25.2 min, 1.5 min lost): Ctrl+O at the desk opened a '#' workspace-symbol picker, not Open folder as the
// home screen promises (Theia's browser build gives Ctrl+O to symbols). Ctrl/Cmd+O opens a folder; symbols are on Ctrl/Cmd+T.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const src = fs.readFileSync(path.join(__dirname, '../src/browser/home-contribution.ts'), 'utf8');

test('Ctrl/Cmd+O is Open folder everywhere; workspace symbols move to Ctrl/Cmd+T', () => {
    const kb = src.slice(src.indexOf('registerKeybindings('), src.indexOf('registerMenus('));
    assert.match(kb, /keybindings\.unregisterKeybinding\('ctrlcmd\+o'\);\n\s+keybindings\.registerKeybinding\(\{ command: OPEN_FOLDER_COMMAND\.id, keybinding: 'ctrlcmd\+o' \}\);/);
    assert.match(kb, /keybindings\.registerKeybinding\(\{ command: WORKSPACE_SYMBOLS_COMMAND_ID, keybinding: 'ctrlcmd\+t' \}\);/);
    assert.match(src, /WORKSPACE_SYMBOLS_COMMAND_ID = 'languages\.workspace\.symbol'/);
    const theia = fs.readFileSync(require.resolve('@theia/monaco/lib/browser/workspace-symbol-command.js', { paths: [path.join(__dirname, '..', '..')] }), 'utf8');
    assert.match(theia, /id: 'languages\.workspace\.symbol'/, 'the command id we rebind still exists in this Theia');
});
