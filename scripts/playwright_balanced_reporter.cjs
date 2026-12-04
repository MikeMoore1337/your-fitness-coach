const fs = require("node:fs");
const path = require("node:path");

const ids = (tests) => tests.map((test) => test.id).sort();
const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);

class BalancedReceiptReporter {
  printsToStdio() {
    return false;
  }

  onBegin(config, suite) {
    const tests = suite.allTests();
    this.collecting = Boolean(process.env.YFC_E2E_COLLECTION_FILE);
    if (this.collecting) {
      const collected = tests.map((test) => ({
        id: test.id,
        file: path
          .relative(config.rootDir, test.location.file)
          .split(path.sep)
          .join("/"),
        titlePath: test.titlePath(),
      }));
      fs.writeFileSync(
        process.env.YFC_E2E_COLLECTION_FILE,
        JSON.stringify(collected),
      );
      return;
    }
    this.selected = ids(tests);
    this.outcomes = new Map();
    this.durations = new Map();
    try {
      this.plan = JSON.parse(fs.readFileSync(process.env.YFC_E2E_PLAN, "utf8"));
      this.invalid = !same(this.selected, this.plan.selected);
    } catch (error) {
      console.error(`Cannot read balanced Playwright plan: ${error.message}`);
      this.invalid = true;
    }
    this.retries = 0;
  }

  onTestEnd(test, result) {
    if (!this.outcomes) return;
    if (
      !Number.isInteger(result.retry) ||
      result.retry < 0 ||
      (result.retry === 0 && this.outcomes.has(test.id)) ||
      (result.retry > 0 && !this.outcomes.has(test.id))
    )
      this.invalid = true;
    if (result.retry > 0) this.retries += 1;
    if (!Number.isFinite(result.duration) || result.duration < 0)
      this.invalid = true;
    this.durations.set(
      test.id,
      (this.durations.get(test.id) || 0) + Math.round(result.duration),
    );
    this.outcomes.set(test.id, result.status);
  }

  onEnd(result) {
    if (this.collecting || result.status !== "passed") return;
    if (
      !this.outcomes ||
      this.invalid ||
      !same([...this.outcomes.keys()].sort(), this.selected)
    ) {
      console.error(
        "Balanced Playwright execution differs from the planned shard",
      );
      return { status: "failed" };
    }
    const skipped = [...this.outcomes]
      .filter(([, status]) => status === "skipped")
      .map(([id]) => id)
      .sort();
    try {
      fs.writeFileSync(
        process.env.YFC_E2E_RECEIPT,
        JSON.stringify({
          shard: this.plan.shard,
          sha: process.env.GITHUB_SHA,
          run: process.env.GITHUB_RUN_ID,
          attempt: process.env.GITHUB_RUN_ATTEMPT,
          all: this.plan.all,
          selected: this.selected,
          skipped,
          retries: this.retries,
          durations_ms: Object.fromEntries(this.durations),
        }),
      );
    } catch (error) {
      console.error(
        `Cannot write balanced Playwright receipt: ${error.message}`,
      );
      return { status: "failed" };
    }
  }
}

module.exports = BalancedReceiptReporter;
