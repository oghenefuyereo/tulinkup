"use strict";

const pool = require("../config/db");

const {
  campusRoomNamespace,
  createCampusClassroomLifecycle
} = require("../services/campusClassroomLifecycle");

function createCampusClassroomWorker({
  database = pool,
  intervalMs = 15000
} = {}) {
  let timer = null;
  let pending = null;

  const namespace = campusRoomNamespace();

  const lifecycle = createCampusClassroomLifecycle({
    database,
    namespace
  });

  function tick() {
    if (pending) return;

    pending = lifecycle.runCleanup()
      .catch(() => {
        console.error("Campus classroom worker will retry.");
      })
      .finally(() => {
        pending = null;
      });
  }

  function start() {
    if (!namespace || timer) return;

    timer = setInterval(tick, intervalMs);

    tick();

    console.log("Campus classroom cleanup worker started.");
  }

  async function stop() {
    if (timer) clearInterval(timer);

    timer = null;

    await pending;
  }

  return { start, stop };
}

module.exports = { createCampusClassroomWorker };
