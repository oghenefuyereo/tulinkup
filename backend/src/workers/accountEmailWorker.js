"use strict";

const { enabled, runAccountEmailCycle, cleanAccountEmailQueue } = require("../services/accountEmailService");

function createAccountEmailWorker() {
  let timer;
  let current;
  let nextCleanup = 0;

  function tick() {
    if (current || !enabled()) return;
    current = (async () => {
      if (Date.now() >= nextCleanup) {
        await cleanAccountEmailQueue();
        nextCleanup = Date.now() + 60000;
      }
      await runAccountEmailCycle();
    })().catch(() => console.error("Account email worker cycle failed.")).finally(() => {
      current = undefined;
    });
  }

  return {
    start() {
      if (timer || !enabled()) return;
      timer = setInterval(tick, 1000);
      timer.unref();
      tick();
    },
    async stop() {
      clearInterval(timer);
      timer = undefined;
      await current;
    }
  };
}

module.exports = { createAccountEmailWorker };
