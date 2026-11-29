const fs = require('node:fs');
const path = 'frontend/node_modules/playwright-core/lib/coreBundle.js';
const source = fs.readFileSync(path, 'utf8');
const needle = '      _setSession(session2) {\n        eventsHelper.removeEventListeners(this._sessionListeners);\n        this._session = session2;\n        this.rawKeyboard.setSession(session2);';
if (source.split(needle).length !== 2) throw new Error('WebKit session hook is not unique');
const hook = `${needle}
        let profileQueue = Promise.resolve();
        let records = [];
        const collect = (record) => {
          if (!record) return;
          const data = record.data || {};
          const start = record.startTime ?? data.startTime;
          const end = record.endTime ?? data.endTime;
          const frames = Array.isArray(record.stackTrace) ? record.stackTrace : record.stackTrace?.callFrames || [];
          const stack = (Array.isArray(frames) ? frames : []).slice(0, 5).map(frame => ({name: frame.functionName, line: frame.lineNumber, column: frame.columnNumber}));
          const detail = {};
          for (const key of ['timerId', 'timeout', 'functionName', 'lineNumber', 'columnNumber']) if (data[key] !== undefined) detail[key] = data[key];
          records.push({type: record.type, duration: typeof start === 'number' && typeof end === 'number' ? end - start : null, keys: Object.keys(data).filter(key => /time/i.test(key)), detail, stack});
          for (const child of record.children || []) collect(child);
        };
        session2.on('Timeline.eventRecorded', ({record}) => collect(record));
        session2.on('Console.messageAdded', ({message}) => {
          if (message?.text === 'PULSE_PROFILE_START') profileQueue = profileQueue.then(async () => {
            records = [];
            await session2.send('Timeline.enable');
            await session2.send('Timeline.start', {maxCallStackDepth: 0});
          });
          if (message?.text === 'PULSE_PROFILE_STOP') profileQueue = profileQueue.then(async () => {
            await session2.send('Timeline.stop');
            const groups = {};
            for (const item of records) {
              const group = groups[item.type] ||= {count: 0, total: 0, max: 0, keys: item.keys};
              group.count++;
              if (item.duration !== null) { group.total += item.duration; group.max = Math.max(group.max, item.duration); }
            }
            console.log('PULSE_WEBKIT_TIMELINE', JSON.stringify(groups));
            console.log('PULSE_WEBKIT_SLOW_EVENTS', JSON.stringify(records.filter(item => item.duration !== null && item.duration >= 0.005).sort((a, b) => b.duration - a.duration).slice(0, 24)));
          });
          profileQueue.catch((e) => console.log('PULSE_WEBKIT_TIMELINE_ERROR', e.message));
        });`;
fs.writeFileSync(path, source.replace(needle, hook));
