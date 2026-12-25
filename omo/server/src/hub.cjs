'use strict';
// The live room hub: authenticated sockets, presence, chat, emotes, voice signalling relay, agent
// status summaries and the shared WorldSpec with revision-based optimistic concurrency.
// Terminals are NEVER shared: there is no message type for terminal data, input or screens.
const crypto = require('crypto');
const U = require('./util.cjs');
const P = require('../vendor/presence-protocol.cjs');
const { applyBatch } = require('./world-guard.cjs');
const { issueInvite } = require('./store.cjs');
const { PROTOCOL_VERSION, LIMITS, MIN_ROLE, parseClient } = require('./protocol.cjs');
const { Buckets } = require('./rate.cjs');
const { RoomCodeTable } = require('../vendor/room-code.cjs'); // promise:share: short room codes for invites
const DW = require('../vendor/desk-watch.cjs'); // presence v1: read-only desk watching

const CLOSE = Object.freeze({ normal: 1000, policy: 1008, tooBig: 1009, auth: 4001, forbidden: 4003, replaced: 4009, rate: 4029, full: 4030, removed: 4040, shutdown: 1001 });

class Semaphore {
    constructor(n) { this.n = n; this.q = []; }
    async run(fn) {
        if (this.n <= 0) await new Promise(r => this.q.push(r));
        this.n--;
        try { return await fn(); } finally { this.n++; const next = this.q.shift(); if (next) next(); }
    }
}

class Hub {
    constructor({ data, log = () => {}, publicUrl }) {
        this.data = data; this.log = log; this.publicUrl = publicUrl;
        this.rooms = new Map();     // roomId -> live room { rec, conns: Map<memberId, conn>, chat: [], agents: Map, saveTimer }
        this.authCache = new Map(); // sha256(token) -> { roomId, memberId, tokenHash }
        this.scrypt = new Semaphore(4);
        // promise:share — short codes ('MARS-4827') -> the signed invite. Memory only; an entry lives exactly as long as its invite.
        this.codes = new RoomCodeTable(n => crypto.randomInt(n));
        this.rate = {
            pose: new Buckets({ capacity: 40, perSecond: 20 }),
            chat: new Buckets({ capacity: P.CHAT_RATE_COUNT, perSecond: P.CHAT_RATE_COUNT / (P.CHAT_RATE_WINDOW_MS / 1000) }),
            emote: new Buckets({ capacity: 6, perSecond: 0.5 }),
            signal: new Buckets({ capacity: 200, perSecond: 50 }),
            world: new Buckets({ capacity: 10, perSecond: 1 }),
            admin: new Buckets({ capacity: 20, perSecond: 0.2 }),
            agent: new Buckets({ capacity: 10, perSecond: 2 }),
            misc: new Buckets({ capacity: 30, perSecond: 10 }),
            deskFrame: new Buckets({ capacity: 40, perSecond: 25 }) // presence v1: 10 fps x a few chunks; extra frames drop quietly
        };
    }

    // ---------- rooms ----------
    live(roomId) {
        let r = this.rooms.get(roomId);
        if (r) return r;
        if (!this.data.exists(roomId)) return null;
        // presence v1: shares = memberId -> Map<desk, { state, kicked: Set<memberId> }> (memory only; gone when the sharer leaves)
        // presence v1: kicked = "member:desk" -> Set<watcherId>, kept across a sharer's reconnect, cleared by an explicit Stop.
        r = { rec: this.data.read(roomId), conns: new Map(), chat: [], agents: new Map(), saveTimer: null, shares: new Map(), kicked: new Map() };
        this.rooms.set(roomId, r);
        return r;
    }
    saveNow(r) { if (r.saveTimer) { clearTimeout(r.saveTimer); r.saveTimer = null; } this.data.write(r.rec); }
    saveSoon(r) {
        if (r.saveTimer) return;
        r.saveTimer = setTimeout(() => {
            r.saveTimer = null;
            try { this.data.write(r.rec); } catch (e) { this.log('save failed', r.rec.id, e.message); }
        }, 2000);
        r.saveTimer.unref?.();
    }
    flushAll() { for (const r of this.rooms.values()) if (r.saveTimer) this.saveNow(r); }

    // ---------- accounts ----------
    /** Verify a bearer token. Returns { r, member } or null. scrypt runs through a small semaphore. */
    async authenticate(token) {
        const parsed = U.parseToken(token);
        if (!parsed) return null;
        const r = this.live(parsed.roomId);
        const member = r?.rec.members[parsed.memberId];
        if (!member) return null;
        const key = U.sha256(token);
        const cached = this.authCache.get(key);
        if (cached && cached.tokenHash === member.tokenHash) return { r, member };
        const ok = await this.scrypt.run(() => U.verifySecret(parsed.secret, member.tokenHash));
        if (!ok || r.rec.members[parsed.memberId] !== member) return null;
        if (this.authCache.size > 5000) this.authCache.clear();
        this.authCache.set(key, { tokenHash: member.tokenHash });
        return { r, member };
    }
    nameTaken(r, name, exceptId) { const k = name.toLowerCase(); return Object.values(r.rec.members).some(m => m.id !== exceptId && m.name.toLowerCase() === k); }

    /**
     * promise:share — what a typed room code stands for: { ok, value: { token, roomId, invite } } or { ok: false, message }.
     * Throws only for a malformed code (readable message).
     */
    lookupCode(code) { return this.codes.lookup(code); }

    /** Redeem a signed, expiring, single-use invite. Returns the new member's token (shown once). */
    async redeemInvite(inviteToken, rawName) {
        const name = U.displayName(rawName);
        let roomId;
        try { roomId = JSON.parse(Buffer.from(String(inviteToken).split('.')[1] || '', 'base64url').toString('utf8')).r; } catch { /* fallthrough */ }
        const r = U.ROOM_ID_RE.test(roomId || '') ? this.live(roomId) : null;
        const bad = new Error('This invite is invalid, expired, revoked or already used.');
        if (!r) throw bad;
        const payload = U.verifyInvite(Buffer.from(r.rec.inviteKey, 'hex'), inviteToken);
        if (!payload || payload.r !== r.rec.id || payload.exp <= Date.now() || r.rec.usedInvites[payload.i] || r.rec.revokedInvites[payload.i]) throw bad;
        const record = this.data.readInviteRecords(r.rec.id).find(x => x.id === payload.i);
        if (!record || record.revokedAt || record.usedAt || record.role !== payload.role || record.expiresAt !== payload.exp) throw bad;
        if (Object.keys(r.rec.members).length >= LIMITS.maxMembersPerRoom) throw new Error('This room is full.');
        if (this.nameTaken(r, name)) throw new Error('That name is already used in this room. Choose another.');
        const memberId = U.newMemberId(), secret = U.newSecret(), now = Date.now();
        r.rec.usedInvites[payload.i] = { at: now, member: memberId };   // reserve synchronously: single use even across awaits
        let tokenHash;
        try { tokenHash = await this.scrypt.run(() => U.hashSecret(secret)); } catch (e) { delete r.rec.usedInvites[payload.i]; throw e; }
        r.rec.members[memberId] = { id: memberId, name, role: payload.role, tokenHash, createdAt: now, lastSeenAt: 0, via: payload.i };
        this.saveNow(r);
        try { this.data.writeInviteRecord(r.rec.id, { ...record, usedAt: now, usedBy: memberId }); } catch (e) { this.log('invite record update failed', e.message); }
        this.data.audit({ event: 'invite-used', room: r.rec.id, invite: payload.i, member: memberId, role: payload.role });
        this.codes.removeWhere(v => v.roomId === r.rec.id && v.invite === payload.i); // promise:share: a used invite's code is gone too
        this.broadcast(r, { type: 'member-added', member: this.publicMember(r, r.rec.members[memberId]) });
        return { roomId: r.rec.id, roomName: r.rec.name, memberId, role: payload.role, name, token: U.formatToken(r.rec.id, memberId, secret) };
    }

    // ---------- views ----------
    publicMember(r, m) { return { id: m.id, name: m.name, role: m.role, online: r.conns.has(m.id) }; }
    presenceOf(conn) {
        const out = { id: conn.member.id, name: conn.member.name, role: conn.member.role, colour: conn.colour };
        if (conn.pose) out.pose = conn.pose;
        if (conn.voice) out.voice = { ...conn.voice };
        return out;
    }
    welcome(r, conn) {
        const agents = {};
        for (const [id, stations] of r.agents) if (r.conns.has(id)) agents[id] = stations;
        return {
            type: 'welcome', protocol: PROTOCOL_VERSION,
            room: { id: r.rec.id, name: r.rec.name },
            self: { id: conn.member.id, name: conn.member.name, role: conn.member.role, colour: conn.colour },
            world: r.rec.world,
            presence: [...r.conns.values()].map(c => this.presenceOf(c)),
            members: Object.values(r.rec.members).map(m => this.publicMember(r, m)),
            chat: r.chat.slice(-LIMITS.chatBacklog),
            agents,
            host: this.hostFor(r, conn.member), // host desks: in the snapshot itself, so no desk can open before the app knows
            deskShares: this.shareList(r), // presence v1: who shares which desk + a state word. Never screen text.
            limits: { maxFrameBytes: LIMITS.maxFrameBytes, chatTextMax: P.CHAT_TEXT_MAX, voiceSignalMax: P.VOICE_SIGNAL_MAX_CHARS }
        };
    }

    // ---------- shared room areas ----------
    /** The areas document of a room, re-read only when the file changed. */
    areasOf(r) {
        const stamp = this.data.areasStamp(r.rec.id);
        if (stamp !== r.areasStamp) { r.areasStamp = stamp; const doc = stamp ? this.data.readAreas(r.rec.id) : undefined; if (doc || !stamp) r.areas = doc; }
        return r.areas;
    }
    /** Tell everyone in the room when the areas changed. A deleted file sends an empty list, so a withdrawn link goes away. True = sent. */
    syncAreas(r) {
        const doc = this.areasOf(r); if (r.areasSent === doc) return false;
        r.areasSent = doc; this.broadcast(r, { type: 'areas', ...(doc || { at: Date.now(), areas: [] }) }); return true;
    }
    /** Called by the server's timer. */
    pollAreas() { for (const r of this.rooms.values()) if (r.conns.size) { this.syncAreas(r); this.syncHost(r); } }

    // ---------- host desks ----------
    /** The room's host computer, re-read only when the file changed. Name, address and folder names; never a login or a key. */
    hostOf(r) {
        const stamp = this.data.hostStamp(r.rec.id);
        if (stamp !== r.hostStamp) { r.hostStamp = stamp; r.host = stamp ? this.data.readHost(r.rec.id) : undefined; r.hostNews = true; }
        return r.host;
    }
    /** What one member may know: builders and owners get the host, everyone else null. */
    hostFor(r, member) { return U.atLeast(member.role, 'builder') ? this.hostOf(r) || null : null; }
    syncHost(r) {
        this.hostOf(r); if (!r.hostNews) return; // a join may have read the new file first: the people already in still have to hear it
        r.hostNews = false; for (const c of r.conns.values()) this.send(c, { type: 'host', host: this.hostFor(r, c.member) });
    }

    // ---------- sockets ----------
    send(conn, msg) { if (conn.ws.readyState === 1) conn.ws.send(JSON.stringify(msg)); }
    broadcast(r, msg, exceptId) { const text = JSON.stringify(msg); for (const [id, c] of r.conns) if (id !== exceptId && c.ws.readyState === 1) c.ws.send(text); }

    /** Attach an authenticated socket. Replaces an older socket of the same member. */
    attach(ws, auth, hello, ip) {
        const { r, member } = auth;
        if (!r.conns.has(member.id) && r.conns.size >= LIMITS.maxOnlinePerRoom) { ws.close(CLOSE.full, 'Room is full'); return null; }
        if (hello.name && hello.name !== member.name) {
            if (this.nameTaken(r, hello.name, member.id)) { ws.close(CLOSE.policy, 'Name already used in this room'); return null; }
            member.name = hello.name;
        }
        const old = r.conns.get(member.id);
        const conn = { ws, r, member, ip, colour: hello.colour || old?.colour || P.PRESENCE_COLOURS[parseInt(member.id.slice(2, 4), 16) % P.PRESENCE_COLOURS.length], pose: hello.pose, voice: null, strikes: 0 };
        if (old) { old.replaced = true; old.ws.close(CLOSE.replaced, 'Signed in elsewhere'); }
        r.conns.set(member.id, conn);
        member.lastSeenAt = Date.now(); this.saveSoon(r);
        this.send(conn, this.welcome(r, conn));
        if (!this.syncAreas(r) && r.areas) this.send(conn, { type: 'areas', ...r.areas });
        this.broadcast(r, { type: 'presence-join', member: this.presenceOf(conn) }, member.id);
        this.log('join', r.rec.id, member.id, member.role);
        return conn;
    }
    detach(conn) {
        const { r, member } = conn;
        if (r.conns.get(member.id) !== conn) return;
        r.conns.delete(member.id);
        r.agents.delete(member.id);
        this.dropShares(r, member.id, 'left'); // presence v1: a sharer who leaves stops sharing at once
        this.stopWatching(r, conn);            // presence v1: a watcher who leaves drops off every sharer's list
        member.lastSeenAt = Date.now(); this.saveSoon(r);
        this.broadcast(r, { type: 'presence-leave', id: member.id });
        // Rooms stay loaded (<= 64 KiB world each) so an in-flight join never writes to a stale copy.
    }

    reply(conn, id, body) { this.send(conn, { type: 'reply', id, ok: true, ...body }); }
    fail(conn, id, error, extra = {}) { this.send(conn, { type: 'error', id, error, ...extra }); }
    limited(conn, bucket, id) {
        if (this.rate[bucket].take(`${conn.r.rec.id}:${conn.member.id}`)) return false;
        conn.strikes++;
        this.fail(conn, id, 'Slow down.', { code: 'rate' });
        if (conn.strikes > 50) conn.ws.close(CLOSE.rate, 'Rate limit');
        return true;
    }

    /** Handle one text frame from an authenticated connection. */
    async handle(conn, text) {
        const { r } = conn;
        let m;
        try { m = parseClient(text, r.rec.world.shell); } catch (e) { conn.strikes++; this.fail(conn, undefined, e.message, { code: 'bad-request' }); if (conn.strikes > 50) conn.ws.close(CLOSE.policy, 'Too many bad frames'); return; }
        const member = r.rec.members[conn.member.id];
        if (!member) { conn.ws.close(CLOSE.removed, 'Removed from room'); return; }
        conn.member = member;
        const need = MIN_ROLE[m.type];
        if (!need || !U.atLeast(member.role, need)) { this.fail(conn, m.id, `Your role (${member.role}) cannot do that.`, { code: 'forbidden' }); return; }
        switch (m.type) {
            case 'ping': this.reply(conn, m.id, { at: Date.now() }); return;
            case 'pose':
                if (this.limited(conn, 'pose', m.id)) return;
                conn.pose = m.pose;
                this.broadcast(r, { type: 'pose', id: member.id, pose: m.pose }, member.id);
                return;
            case 'colour':
                if (this.limited(conn, 'misc', m.id)) return;
                conn.colour = m.colour;
                this.broadcast(r, { type: 'presence-update', member: this.presenceOf(conn) });
                return;
            case 'emote': {
                if (this.limited(conn, 'emote', m.id)) return;
                const msg = this.chatMessage(conn, { kind: 'emote', emote: m.emote });
                this.broadcast(r, { type: 'chat', message: msg });
                return;
            }
            case 'chat': {
                if (this.limited(conn, 'chat', m.id)) return;
                if (U.looksSecret(m.say.text)) { this.fail(conn, m.id, 'That message looks like it holds a secret, token or file path. It was not sent.', { code: 'secret' }); return; }
                const msg = this.chatMessage(conn, m.say);
                r.chat.push(msg); if (r.chat.length > LIMITS.chatBacklog) r.chat.splice(0, r.chat.length - LIMITS.chatBacklog);
                this.broadcast(r, { type: 'chat', message: msg });
                return;
            }
            case 'voice': {
                if (this.limited(conn, 'misc', m.id)) return;
                const prev = conn.voice?.session;
                conn.voice = m.status;
                if (prev && prev !== m.status?.session) this.broadcast(r, { type: 'signal', from: member.id, fromSession: prev, kind: 'bye', data: '' }, member.id);
                this.broadcast(r, { type: 'presence-update', member: this.presenceOf(conn) });
                return;
            }
            case 'signal': {
                if (this.limited(conn, 'signal', m.id)) return;
                const s = m.signal;
                if (!conn.voice || conn.voice.session !== s.session) { this.fail(conn, m.id, 'Turn on voice first.', { code: 'voice-off' }); return; }
                const target = r.conns.get(s.to);
                // Members only: viewers never take part in voice, and only same-room, voice-enabled peers are reachable.
                if (!target || target === conn || !U.atLeast(target.member.role, 'member') || !target.voice || target.voice.session !== s.toSession) return; // stale peer: drop quietly
                this.send(target, { type: 'signal', from: member.id, fromSession: s.session, kind: s.kind, data: s.data });
                return;
            }
            case 'agent-status': {
                if (this.limited(conn, 'agent', m.id)) return;
                r.agents.set(member.id, m.stations);
                this.broadcast(r, { type: 'agent-status', member: member.id, stations: m.stations });
                return;
            }
            // ---- presence v1: read-only desk watching (no message carries keys, paste or resize from a watcher) ----
            case 'desk-share': {
                if (this.limited(conn, 'misc', m.id)) return;
                let mine = r.shares.get(member.id);
                if (m.on) {
                    if (!mine) r.shares.set(member.id, mine = new Map());
                    const had = mine.get(m.desk);
                    if (!had && mine.size >= DW.DESK_SHARES_MAX) { this.fail(conn, m.id, `Share at most ${DW.DESK_SHARES_MAX} desks at once.`, { code: 'forbidden' }); return; }
                    mine.set(m.desk, { state: m.state });
                    if (!had) this.data.audit({ event: 'desk-shared', room: r.rec.id, member: member.id, desk: m.desk });
                } else {
                    r.kicked.delete(`${member.id}:${m.desk}`); // an explicit Stop clears "removed watchers"; the next share starts fresh
                    if (!mine?.has(m.desk)) { this.reply(conn, m.id, {}); return; }
                    mine.delete(m.desk); if (!mine.size) r.shares.delete(member.id);
                    this.endWatches(r, member.id, m.desk, 'unshared');
                    this.data.audit({ event: 'desk-unshared', room: r.rec.id, member: member.id, desk: m.desk });
                }
                this.reply(conn, m.id, {});
                this.broadcast(r, { type: 'desk-shares', shares: this.shareList(r) });
                if (m.on) this.sendWatchers(r, member.id, m.desk);
                return;
            }
            case 'desk-watch': {
                if (this.limited(conn, 'misc', m.id)) return;
                const key = `${m.member}:${m.desk}`;
                if (m.on) {
                    if (m.member === member.id) { this.fail(conn, m.id, 'That is your own desk.', { code: 'bad-request' }); return; }
                    const share = r.shares.get(m.member)?.get(m.desk);
                    if (!share || !r.conns.has(m.member)) { this.fail(conn, m.id, 'That desk is not shared right now.', { code: 'not-shared' }); return; }
                    if (r.kicked.get(key)?.has(member.id)) { this.fail(conn, m.id, 'The owner of that desk stopped you watching it. Ask them to share it again.', { code: 'forbidden' }); return; }
                    conn.watching ||= new Set(); conn.watching.add(key);
                } else conn.watching?.delete(key);
                this.reply(conn, m.id, {});
                this.sendWatchers(r, m.member, m.desk);
                return;
            }
            case 'desk-kick': {
                if (this.limited(conn, 'misc', m.id)) return;
                const share = r.shares.get(member.id)?.get(m.desk);
                if (!share) { this.fail(conn, m.id, 'You are not sharing that desk.', { code: 'not-shared' }); return; }
                if (!r.rec.members[m.member]) { this.fail(conn, m.id, 'No such member.', { code: 'not-found' }); return; } // S2: only real members, bounded by the room size
                const kk = `${member.id}:${m.desk}`;
                if (!r.kicked.has(kk)) {
                    // Bounded: at most 2 x DESK_SHARES_MAX remembered desks per sharer (oldest forgotten first).
                    const own = [...r.kicked.keys()].filter(k => k.startsWith(`${member.id}:`));
                    if (own.length >= DW.DESK_SHARES_MAX * 2) r.kicked.delete(own[0]);
                    r.kicked.set(kk, new Set());
                }
                r.kicked.get(kk).add(m.member);
                const c = r.conns.get(m.member), key = `${member.id}:${m.desk}`;
                if (c?.watching?.delete(key)) this.send(c, { type: 'desk-watch-ended', member: member.id, desk: m.desk, reason: 'removed' });
                this.data.audit({ event: 'desk-watcher-removed', room: r.rec.id, member: member.id, desk: m.desk, watcher: m.member });
                this.reply(conn, m.id, {});
                this.sendWatchers(r, member.id, m.desk);
                return;
            }
            case 'desk-state': { // a state word for a desk that is ALREADY shared; never starts a share. Dropped quietly when limited.
                if (!this.rate.misc.take(`${r.rec.id}:${member.id}`)) return;
                const share = r.shares.get(member.id)?.get(m.desk);
                if (!share || share.state === m.state) return;
                share.state = m.state;
                this.broadcast(r, { type: 'desk-shares', shares: this.shareList(r) });
                return;
            }
            case 'desk-frame': {
                if (!r.shares.get(member.id)?.has(m.desk)) { this.fail(conn, m.id, 'Share this desk first.', { code: 'not-shared' }); return; }
                if (!this.rate.deskFrame.take(`${r.rec.id}:${member.id}`)) { this.send(conn, { type: 'desk-resend', desk: m.desk }); return; } // N2: dropped; ask for a full screen next
                // Defence in depth: the sharer's IDE already hid key-looking spans; hide them again here.
                const lines = m.lines.map(([i, t]) => [i, DW.redactDeskLine(t)]);
                const key = `${member.id}:${m.desk}`;
                const text = JSON.stringify({ type: 'desk-frame', member: member.id, desk: m.desk, cols: m.cols, rows: m.rows, full: m.full, seq: m.seq, lines });
                for (const c of r.conns.values()) if (c !== conn && c.watching?.has(key) && c.ws.readyState === 1) c.ws.send(text);
                return;
            }
            case 'world-get': this.reply(conn, m.id, { world: r.rec.world }); return;
            case 'world-ops': {
                if (this.limited(conn, 'world', m.id)) return;
                const ops = Array.isArray(m.ops) ? m.ops : [];
                if (member.role !== 'owner' && ops.some(o => o && o.op === 'update-station' && o.station && typeof o.station === 'object' && 'locked' in o.station)) {
                    this.fail(conn, m.id, 'Only the room owner can lock or unlock desks.', { code: 'forbidden' }); return;
                }
                const res = applyBatch(r.rec.world, m.baseRevision, m.ops);
                if (!res.ok) { this.fail(conn, m.id, res.error, { code: res.conflict ? 'conflict' : 'invalid', revision: r.rec.world.revision }); return; }
                r.rec.world = res.world;
                this.saveNow(r); // durable before anyone sees it
                this.reply(conn, m.id, { revision: res.world.revision });
                this.broadcast(r, { type: 'world', world: res.world, by: member.id, ops: res.ops });
                this.data.audit({ event: 'world-ops', room: r.rec.id, member: member.id, revision: res.world.revision, ops: res.ops.map(o => o.op) });
                return;
            }
            case 'rotate-token': {
                if (this.limited(conn, 'admin', m.id)) return;
                const secret = U.newSecret();
                member.tokenHash = await this.scrypt.run(() => U.hashSecret(secret));
                this.saveNow(r);
                this.data.audit({ event: 'token-rotated', room: r.rec.id, member: member.id });
                this.reply(conn, m.id, { token: U.formatToken(r.rec.id, member.id, secret) });
                return;
            }
            case 'invite-create': {
                if (this.limited(conn, 'admin', m.id)) return;
                const out = issueInvite(this.data, r.rec, { role: m.role, ttlMs: m.ttlMs, note: m.note, createdBy: member.id, publicUrl: this.publicUrl });
                // promise:share: a short room code for the same invite (same expiry, single use). The code holds no token.
                const code = this.codes.issue({ token: out.token, roomId: r.rec.id, invite: out.record.id }, out.record.expiresAt);
                this.reply(conn, m.id, { invite: out.record, token: out.token, link: out.link, code });
                return;
            }
            case 'invite-list': {
                const now = Date.now();
                const list = this.data.readInviteRecords(r.rec.id).map(x => ({ ...x, status: x.revokedAt || r.rec.revokedInvites[x.id] ? 'revoked' : x.usedAt || r.rec.usedInvites[x.id] ? 'used' : x.expiresAt <= now ? 'expired' : 'open' }));
                this.reply(conn, m.id, { invites: list });
                return;
            }
            case 'invite-revoke': {
                if (this.limited(conn, 'admin', m.id)) return;
                const rec = this.data.readInviteRecords(r.rec.id).find(x => x.id === m.invite);
                if (!rec) { this.fail(conn, m.id, 'No such invite.'); return; }
                r.rec.revokedInvites[m.invite] = { at: Date.now(), by: member.id };
                this.codes.removeWhere(v => v.roomId === r.rec.id && v.invite === m.invite); // promise:share
                this.saveNow(r);
                this.data.writeInviteRecord(r.rec.id, { ...rec, revokedAt: Date.now() });
                this.data.audit({ event: 'invite-revoked', room: r.rec.id, invite: m.invite, by: member.id });
                this.reply(conn, m.id, {});
                return;
            }
            case 'member-list': this.reply(conn, m.id, { members: Object.values(r.rec.members).map(x => ({ ...this.publicMember(r, x), createdAt: x.createdAt, lastSeenAt: x.lastSeenAt })) }); return;
            case 'member-role': {
                if (this.limited(conn, 'admin', m.id)) return;
                const target = r.rec.members[m.member];
                if (!target || target.role === 'owner') { this.fail(conn, m.id, 'The owner role cannot be changed here.'); return; }
                target.role = m.role; this.saveNow(r);
                this.data.audit({ event: 'role-changed', room: r.rec.id, member: target.id, role: m.role, by: member.id });
                const c = r.conns.get(target.id);
                if (c) {
                    c.member = target;
                    if (!U.atLeast(m.role, 'member') && c.voice) { this.broadcast(r, { type: 'signal', from: target.id, fromSession: c.voice.session, kind: 'bye', data: '' }, target.id); c.voice = null; }
                    if (!U.atLeast(m.role, 'member')) { r.agents.delete(target.id); this.dropShares(r, target.id, 'role'); } // presence v1: a viewer cannot share
                    this.send(c, { type: 'host', host: this.hostFor(r, target) }); // host desks: a role change gives or takes the option at once
                    this.send(c, { type: 'self', self: { id: target.id, name: target.name, role: target.role, colour: c.colour } });
                    this.broadcast(r, { type: 'presence-update', member: this.presenceOf(c) });
                }
                this.broadcast(r, { type: 'member-updated', member: this.publicMember(r, target) });
                this.reply(conn, m.id, {});
                return;
            }
            case 'member-remove': {
                if (this.limited(conn, 'admin', m.id)) return;
                const target = r.rec.members[m.member];
                if (!target || target.role === 'owner') { this.fail(conn, m.id, 'The owner cannot be removed.'); return; }
                delete r.rec.members[target.id]; this.saveNow(r);
                for (const [k, set] of r.kicked) { if (k.startsWith(`${target.id}:`)) r.kicked.delete(k); else set.delete(target.id); } // presence v1
                this.data.audit({ event: 'member-removed', room: r.rec.id, member: target.id, by: member.id });
                const c = r.conns.get(target.id);
                if (c) c.ws.close(CLOSE.removed, 'Removed from room');
                this.broadcast(r, { type: 'member-removed', id: target.id });
                this.reply(conn, m.id, {});
                return;
            }
            default: this.fail(conn, m.id, 'Unknown message type.');
        }
    }
    // ---------- presence v1: desk watching ----------
    shareList(r) {
        const out = [];
        for (const [mid, desks] of r.shares) if (r.conns.has(mid)) for (const [desk, s] of desks) out.push({ member: mid, desk, state: s.state });
        return out;
    }
    /** Tell watchers of one desk that it ended, and forget their watch. */
    endWatches(r, memberId, desk, reason) {
        const key = `${memberId}:${desk}`;
        for (const c of r.conns.values()) if (c.watching?.delete(key)) this.send(c, { type: 'desk-watch-ended', member: memberId, desk, reason });
    }
    dropShares(r, memberId, reason) {
        const desks = r.shares.get(memberId); if (!desks) return;
        r.shares.delete(memberId);
        for (const desk of desks.keys()) this.endWatches(r, memberId, desk, reason);
        this.broadcast(r, { type: 'desk-shares', shares: this.shareList(r) }); // the sharer's own IDE learns it too (S1)
    }
    stopWatching(r, conn) {
        if (!conn.watching?.size) return;
        const keys = [...conn.watching]; conn.watching.clear();
        for (const k of keys) { const i = k.indexOf(':'); this.sendWatchers(r, k.slice(0, i), k.slice(i + 1)); }
    }
    /** The sharer always knows who is watching each desk. */
    sendWatchers(r, memberId, desk) {
        const owner = r.conns.get(memberId); if (!owner) return;
        const key = `${memberId}:${desk}`;
        const watchers = [...r.conns.values()].filter(c => c.watching?.has(key)).map(c => ({ id: c.member.id, name: c.member.name }));
        this.send(owner, { type: 'desk-watchers', desk, watchers });
    }
    chatMessage(conn, say) {
        const msg = { id: crypto.randomBytes(8).toString('hex'), from: conn.member.id, fromName: conn.member.name, colour: conn.colour, at: Date.now(), kind: say.kind };
        if (say.kind === 'text') msg.text = say.text; else msg.emote = say.emote;
        return msg;
    }
    closeAll() { for (const r of this.rooms.values()) for (const c of r.conns.values()) c.ws.close(CLOSE.shutdown, 'Server shutting down'); this.flushAll(); }
}

module.exports = { Hub, CLOSE };
