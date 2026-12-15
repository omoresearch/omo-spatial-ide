// r4 (persona n1 23.2 min, blocker, 4 min lost): in a generated world (35 x 33 m) "Join room" always failed with
// "Presence lost. Join again: Error: Invalid room position." The same-PC presence checked every pose against the old
// 12 x 10 m classic room (|x| <= 5.5, -3.8 <= z <= 4.45). It now uses the same limit as the shared-room wire protocol.
const test = require('node:test'), assert = require('node:assert/strict');
const P = require('../lib/common/presence-protocol.js');
const W = require('../lib/common/room-wire-protocol.js');

test('a pose anywhere in a big world is a valid presence pose (lighthouse: x -4.5, z 9.25; open world 150 m)', () => {
    for (const [x, z] of [[-4.5, 8.2], [1.2, 9.25], [17, -16], [150, 150]]) assert.deepEqual(P.presencePose({ x, z, yaw: 0.5, pitch: 0 }), { x, z, yaw: 0.5, pitch: 0 });
});

test('the limit is the wire protocol limit, and bad poses are still refused', () => {
    const L = W.ROOM_POSE_LIMIT_M;
    assert.doesNotThrow(() => P.presencePose({ x: L, z: -L, yaw: 0, pitch: 0 }));
    for (const bad of [{ x: L + 1, z: 0, yaw: 0, pitch: 0 }, { x: 0, z: -L - 1, yaw: 0, pitch: 0 }, { x: NaN, z: 0, yaw: 0, pitch: 0 }, { x: 0, z: 0, yaw: 4, pitch: 0 }, { x: 0, z: 0, yaw: 0, pitch: 2 }, null])
        assert.throws(() => P.presencePose(bad), /Invalid room position/);
});
