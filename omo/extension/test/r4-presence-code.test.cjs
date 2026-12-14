// r4 (persona n1): after a failed join the room code field was empty, so the next Join failed on the code check.
const test = require('node:test'), assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const src = fs.readFileSync(path.join(__dirname, '../src/browser/presence-strip.tsx'), 'utf8');
test('the room code typed last comes back when the strip remounts; it is kept in memory only', () => {
    assert.match(src, /const \[code,setCode\]=React\.useState\(lastRoomCode\);/);
    assert.match(src, /rememberRoomCode\(code\);props\.onJoin\(code,name\);/);
    assert.doesNotMatch(src.slice(src.indexOf('let lastCode'), src.indexOf('export function PresenceStrip')), /localStorage|sessionStorage/);
});
