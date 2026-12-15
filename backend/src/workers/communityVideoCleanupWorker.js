"use strict";

const {
  createMuxVideoService
} = require("../services/muxVideoService");

const {
  validateVideoId
} = require("../services/communityVideoService");

function createCommunityVideoCleanupWorker({
  database,
  intervalMs = 60000
}) {
  let provider;
  let stopped = true;
  let timer = null;
  let active = null;

  function getProvider() {
    if (!provider) {
      provider = createMuxVideoService();
    }

    return provider;
  }

  async function execute(sql, parameters) {
    const result = await database.query(
      sql,
      parameters
    );

    if (result.rows?.length !== 1) {
      throw new Error("Invalid cleanup database response.");
    }

    return result.rows[0].result;
  }

  async function expirePending() {
    await execute(
      `SELECT public.community_videos_expire_pending(
        $1::integer
      ) AS result`,
      [100]
    );
  }

  async function claimJob() {
    const result = await execute(
      `SELECT public.community_videos_claim_cleanup(
        $1::integer
      ) AS result`,
      [1]
    );

    if (
      !Array.isArray(result) ||
      result.length > 1
    ) {
      throw new Error("Invalid cleanup jobs.");
    }

    return result[0] || null;
  }

  async function finishJob(job, success) {
    const result = await execute(
      `SELECT public.community_videos_finish_cleanup(
        $1::uuid,
        $2::uuid,
        $3::boolean
      ) AS result`,
      [
        validateVideoId(job.jobId),
        validateVideoId(job.claimToken),
        success
      ]
    );

    if (result !== true) {
      console.warn(
        "Video cleanup job completion requires reconciliation."
      );
    }
  }

  async function cleanUpload(mux, uploadId) {
    const settled = new Set([
      "cancelled",
      "timed_out",
      "errored"
    ]);

    async function handleCurrentState(upload) {
      if (!upload) {
        return true;
      }

      // A failed or expired upload may have created
      // an asset before cancellation completed.

      if (upload.asset_id) {
        await mux.deleteAsset(upload.asset_id);
        return true;
      }

      if (settled.has(upload.status)) {
        return true;
      }

      return false;
    }

    const upload = await mux.getUpload(uploadId);

    if (await handleCurrentState(upload)) {
      return;
    }

    if (upload.status !== "waiting") {
      throw new Error("Upload status requires reconciliation.");
    }

    try {
      const cancelled =
        await mux.cancelUpload(uploadId);

      if (
        cancelled === null ||
        cancelled.status === "cancelled"
      ) {
        return;
      }
    } catch {
      // Recover if an asset appeared during cancellation.
    }

    const current = await mux.getUpload(uploadId);

    if (await handleCurrentState(current)) {
      return;
    }

    throw new Error("Upload cancellation requires retry.");
  }

  async function processJob(job) {
    let success = false;

    try {
      if (
        job.provider !== "mux" ||
        !["upload", "asset"].includes(job.resourceType) ||
        typeof job.resourceId !== "string" ||
        !/^[A-Za-z0-9_-]{1,255}$/.test(job.resourceId)
      ) {
        throw new Error("Invalid cleanup job.");
      }

      const mux = getProvider();

      if (job.resourceType === "asset") {
        await mux.deleteAsset(job.resourceId);
      } else {
        await cleanUpload(mux, job.resourceId);
      }

      success = true;

    } catch (error) {
      console.warn("Video cleanup scheduled for retry.", {
        name: error?.name,
        code: error?.code,
        message: String(error?.message || "Unknown error").slice(0, 500)
      });
    }

    await finishJob(job, success);
  }

  async function runCycle() {
    if (stopped) {
      return;
    }

    await expirePending();

    // Claim one job at a time to minimize lease expiry.

    for (let i = 0; i < 5 && !stopped; i++) {
      const job = await claimJob();

      if (!job) {
        break;
      }

      await processJob(job);
    }
  }

  function schedule(delay) {
    if (stopped) {
      return;
    }

    timer = setTimeout(() => {
      active = runCycle()
        .catch((error) => {
          console.error("Community video cleanup cycle failed.", {
            name: error?.name,
            code: error?.code,
            message: String(error?.message || "Unknown error").slice(0, 500)
          });
        })
        .finally(() => {
          active = null;

          if (!stopped) {
            schedule(intervalMs);
          }
        });
    }, delay);

    timer.unref?.();
  }

  function start() {
    if (!stopped) {
      return;
    }

    stopped = false;

    schedule(0);
  }

  async function stop() {
    stopped = true;

    if (timer) {
      clearTimeout(timer);
      timer = null;
    }

    if (active) {
      await active;
    }
  }

  return { start, stop };
}

module.exports = {
  createCommunityVideoCleanupWorker
};
