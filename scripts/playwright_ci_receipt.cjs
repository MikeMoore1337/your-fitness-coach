const fs = require('node:fs');
const path = require('node:path');

class PlaywrightCIReceipt {
  printsToStdio() { return true; }

  onBegin(_config, suite) {
    this.directory = process.env.YFC_E2E_PLAN_DIR;
    this.phase = process.env.YFC_E2E_PHASE;
    if (!this.directory || !['plan', 'run'].includes(this.phase)) throw Error('Invalid receipt configuration');
    this.collected = suite.allTests().map(test => test.id).sort();
    if (!this.collected.length || new Set(this.collected).size !== this.collected.length) throw Error('Empty or duplicate Playwright collection');
    fs.mkdirSync(this.directory, { recursive: true });
    if (this.phase === 'plan') {
      fs.writeFileSync(path.join(this.directory, 'plan.json'), JSON.stringify({ all: this.collected }));
    } else {
      this.plan = JSON.parse(fs.readFileSync(path.join(this.directory, 'plan.json'), 'utf8'));
      this.outcomes = new Map();
      this.duplicates = false;
      this.retries = 0;
    }
  }

  onTestEnd(test, result) {
    if (this.phase !== 'run') return;
    if (!Number.isInteger(result.retry) || result.retry < 0 ||
        (result.retry === 0 && this.outcomes.has(test.id)) ||
        (result.retry > 0 && !this.outcomes.has(test.id))) this.duplicates = true;
    if (result.retry > 0) this.retries += 1;
    this.outcomes.set(test.id, result.status);
  }

  onEnd(result) {
    if (this.phase !== 'run' || result.status !== 'passed') return;
    const observed = [...this.outcomes.keys()].sort();
    const expected = new Set(this.plan.all);
    if (this.duplicates || JSON.stringify(observed) !== JSON.stringify(this.collected) ||
        this.collected.some(id => !expected.has(id))) {
      console.error('Playwright execution does not match the collected shard');
      return { status: 'failed' };
    }
    const skipped = [...this.outcomes].filter(([, status]) => status === 'skipped').map(([id]) => id).sort();
    fs.writeFileSync(path.join(this.directory, 'receipt.json'), JSON.stringify({
      shard: process.env.YFC_E2E_SHARD,
      all: this.plan.all,
      selected: this.collected,
      skipped,
      retries: this.retries,
    }));
  }
}

module.exports = PlaywrightCIReceipt;
