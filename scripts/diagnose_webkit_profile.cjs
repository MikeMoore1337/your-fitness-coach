const fs = require('node:fs');
const path = 'frontend/node_modules/playwright-core/lib/coreBundle.js';
let source = fs.readFileSync(path, 'utf8');
const needle = '      _setSession(session2) {\n        eventsHelper.removeEventListeners(this._sessionListeners);\n        this._session = session2;\n        this.rawKeyboard.setSession(session2);';
if (source.split(needle).length !== 2) throw new Error('WebKit session hook is not unique');
const hook = `${needle}
        let profileQueue = Promise.resolve();
        const timings = [];
        session2.on('ScriptProfiler.trackingUpdate', (payload) => {
          const e = payload.event;
          if (e && e.endTime - e.startTime >= 0.005) timings.push([e.type, Math.round((e.endTime - e.startTime) * 1000)]);
        });
        session2.on('ScriptProfiler.trackingComplete', (payload) => {
          const counts = new Map();
          for (const trace of payload.samples?.stackTraces || []) {
            const frame = trace.stackFrames?.at(-1);
            if (!frame) continue;
            const key = [frame.name, frame.line, frame.column].join(':');
            counts.set(key, (counts.get(key) || 0) + 1);
          }
          console.log('PULSE_WEBKIT_PROFILE', JSON.stringify({timings, top: [...counts].sort((a, b) => b[1] - a[1]).slice(0, 30)}));
        });
        session2.on('Console.messageAdded', ({message}) => {
          if (message?.text === 'PULSE_PROFILE_START') profileQueue = profileQueue.then(() => session2.send('ScriptProfiler.startTracking', {includeSamples: true}));
          if (message?.text === 'PULSE_PROFILE_STOP') profileQueue = profileQueue.then(() => session2.send('ScriptProfiler.stopTracking'));
          profileQueue.catch((e) => console.log('PULSE_WEBKIT_PROFILE_ERROR', e.message));
        });`;
fs.writeFileSync(path, source.replace(needle, hook));
