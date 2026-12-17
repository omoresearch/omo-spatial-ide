'use strict';
/* r6: the only IPC channels between the Omo desktop shell (main.cjs) and the page (preload.cjs). */
const CHANNELS = Object.freeze({
    invoke: Object.freeze(['omo:open-dialog', 'omo:save-dialog', 'omo:new-project', 'omo:set-recent', 'omo:info', 'omo:reveal-log']),
    /** main -> page: run a Theia command id (menu clicks). */
    command: 'omo:command'
});
module.exports = { CHANNELS };
