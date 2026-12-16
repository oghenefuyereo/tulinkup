const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const source = fs.readFileSync(
  path.join(
    __dirname,
    "../src/components/feed/useSavedPostStates.js"
  ),
  "utf8"
)
.replace(/import\s+[\s\S]*?\s+from\s+["'][^"']+["'];/g, "")
.replace("export default function", "function");

const EVENT = "tulinkup:saved-posts-changed";

function deferred() {
  let resolve;
  let reject;

  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });

  return { promise, resolve, reject };
}

function environment() {
  const reads = [];
  const writes = [];
  const listeners = new Set();

  const window = {
    addEventListener(type, callback) {
      if (type === EVENT) listeners.add(callback);
    },
    removeEventListener(type, callback) {
      if (type === EVENT) listeners.delete(callback);
    }
  };

  function notify(viewerId, postId, saved) {
    for (const callback of [...listeners]) {
      callback({
        detail: { viewerId, postId, saved }
      });
    }
  }

  function getStatuses(ids, options) {
    const request = deferred();

    reads.push({
      ids,
      signal: options.signal,
      ...request
    });

    return request.promise;
  }

  function setSaved(postId, saved, options) {
    const request = deferred();

    writes.push({
      postId,
      saved,
      signal: options.signal,
      ...request
    });

    return request.promise;
  }

  function mount(initialProps) {
    const slots = [];
    let index = 0;
    let props = initialProps;
    let effects = [];
    let result;

    function useState(initial) {
      const i = index++;

      if (!slots[i]) {
        slots[i] = {
          value: typeof initial === "function"
            ? initial()
            : initial
        };
      }

      return [
        slots[i].value,
        next => {
          slots[i].value =
            typeof next === "function"
              ? next(slots[i].value)
              : next;
        }
      ];
    }

    function useRef(initial) {
      const i = index++;

      if (!slots[i]) {
        slots[i] = { current: initial };
      }

      return slots[i];
    }

    function useEffect(callback, deps) {
      const i = index++;
      const previous = slots[i];

      if (
        !previous ||
        deps.some((value, j) =>
          !Object.is(value, previous.deps[j])
        )
      ) {
        effects.push(() => {
          previous?.cleanup?.();

          slots[i] = {
            deps,
            cleanup: callback()
          };
        });
      }
    }

    const load = new Function(
      "useState",
      "useRef",
      "useEffect",
      "useCallback",
      "SAVED_POSTS_ENABLED",
      "SAVED_POSTS_CHANGED",
      "validSavedPostId",
      "getSavedPostStatuses",
      "setSavedPost",
      "notifySavedPostChanged",
      "window",
      source + "\nreturn useSavedPostStates;"
    );

    const hook = load(
      useState,
      useRef,
      useEffect,
      callback => callback,
      true,
      EVENT,
      id => typeof id === "string" &&
        /^[1-9][0-9]*$/.test(id),
      getStatuses,
      setSaved,
      notify,
      window
    );

    function render(nextProps = props) {
      props = nextProps;
      index = 0;
      effects = [];
      result = hook(props);

      for (const effect of effects) effect();

      return result;
    }

    function unmount() {
      for (const slot of slots) {
        slot?.cleanup?.();
      }
    }

    render();

    return { render, unmount };
  }

  return { reads, writes, notify, mount };
}

async function settle() {
  await new Promise(resolve => setImmediate(resolve));
}

async function ready(statuses = { "10": false }) {
  const env = environment();

  const hook = env.mount({
    viewerId: "1",
    postIds: ["10"]
  });

  env.reads[0].resolve(statuses);
  await settle();

  return { ...env, hook };
}

test("initial bookmark status is loaded", async () => {
  const { hook } = await ready();

  assert.equal(hook.render().statuses["10"], false);
  assert.equal(hook.render().loading, false);
});

test("duplicate post identifiers use one batch", () => {
  const env = environment();

  env.mount({
    viewerId: "1",
    postIds: ["10", "10", "20"]
  });

  assert.equal(env.reads.length, 1);
  assert.deepEqual(env.reads[0].ids, ["10", "20"]);
});

test("unchanged post collection avoids another request", async () => {
  const { hook, reads } = await ready();

  hook.render();
  hook.render();

  assert.equal(reads.length, 1);
});

test("omitted posts cannot be toggled", async () => {
  const { hook, writes } = await ready({});

  assert.equal(
    await hook.render().toggle("10"),
    false
  );

  assert.equal(writes.length, 0);
});

test("save waits for server confirmation", async () => {
  const { hook, writes } = await ready();

  const operation = hook.render().toggle("10");

  assert.equal(hook.render().statuses["10"], false);
  assert.equal(hook.render().pending["10"], true);

  writes[0].resolve({
    postId: "10",
    saved: true
  });

  assert.equal(await operation, true);
  assert.equal(hook.render().statuses["10"], true);
  assert.equal(hook.render().pending["10"], false);
});

test("unsave waits for server confirmation", async () => {
  const { hook, writes } = await ready({
    "10": true
  });

  const operation = hook.render().toggle("10");

  assert.equal(writes[0].saved, false);
  assert.equal(hook.render().statuses["10"], true);

  writes[0].resolve({
    postId: "10",
    saved: false
  });

  assert.equal(await operation, true);
  assert.equal(hook.render().statuses["10"], false);
});

test("duplicate mutations are blocked", async () => {
  const { hook, writes } = await ready();

  const first = hook.render().toggle("10");
  const second = hook.render().toggle("10");

  assert.equal(await second, false);
  assert.equal(writes.length, 1);

  writes[0].resolve({
    postId: "10",
    saved: true
  });

  await first;
});

test("failed mutation preserves previous status", async () => {
  const { hook, writes } = await ready();

  const operation = hook.render().toggle("10");

  writes[0].reject(new Error("Network failure"));

  assert.equal(await operation, false);
  assert.equal(hook.render().statuses["10"], false);
  assert.equal(hook.render().pending["10"], false);
  assert.ok(hook.render().errors["10"]);
});

test("unavailable post loses actionable bookmark", async () => {
  const { hook, writes } = await ready();

  const operation = hook.render().toggle("10");

  writes[0].reject(
    Object.assign(new Error("Unavailable"), {
      status: 404
    })
  );

  await operation;

  assert.equal(
    Object.hasOwn(hook.render().statuses, "10"),
    false
  );
});

test("other account events are ignored", async () => {
  const { hook, notify } = await ready();

  notify("2", "10", true);

  assert.equal(hook.render().statuses["10"], false);
});

test("same account events update bookmark state", async () => {
  const { hook, notify } = await ready();

  notify("1", "10", true);

  assert.equal(hook.render().statuses["10"], true);
});

test("stale batch cannot overwrite newer event", async () => {
  const env = environment();

  const hook = env.mount({
    viewerId: "1",
    postIds: ["10"]
  });

  env.notify("1", "10", true);
  env.reads[0].resolve({ "10": false });

  await settle();

  assert.equal(hook.render().statuses["10"], true);
});

test("account switch hides previous bookmark states", async () => {
  const { hook, reads } = await ready({
    "10": true
  });

  const switched = hook.render({
    viewerId: "2",
    postIds: ["10"]
  });

  assert.deepEqual(switched.statuses, {});
  assert.equal(reads[0].signal.aborted, true);

  reads[1].resolve({ "10": false });
  await settle();

  assert.equal(hook.render().statuses["10"], false);
});

test("late response from previous account is ignored", async () => {
  const env = environment();

  const hook = env.mount({
    viewerId: "1",
    postIds: ["10"]
  });

  hook.render({
    viewerId: "2",
    postIds: ["10"]
  });

  env.reads[1].resolve({ "10": false });
  await settle();

  env.reads[0].resolve({ "10": true });
  await settle();

  assert.equal(hook.render().statuses["10"], false);
});

test("two components synchronize confirmed bookmarks", async () => {
  const env = environment();

  const first = env.mount({
    viewerId: "1",
    postIds: ["10"]
  });

  const second = env.mount({
    viewerId: "1",
    postIds: ["10"]
  });

  env.reads[0].resolve({ "10": false });
  env.reads[1].resolve({ "10": false });

  await settle();

  const operation = first.render().toggle("10");

  env.writes[0].resolve({
    postId: "10",
    saved: true
  });

  await operation;

  assert.equal(first.render().statuses["10"], true);
  assert.equal(second.render().statuses["10"], true);
});

test("large collections are split into batches of 50", async () => {
  const env = environment();

  env.mount({
    viewerId: "1",
    postIds: Array.from(
      { length: 51 },
      (_, i) => String(i + 1)
    )
  });

  assert.equal(env.reads[0].ids.length, 50);

  env.reads[0].resolve({});
  await settle();

  assert.equal(env.reads[1].ids.length, 1);

  env.reads[1].resolve({});
  await settle();
});

test("failed batch supports retry", async () => {
  const env = environment();

  const hook = env.mount({
    viewerId: "1",
    postIds: ["10"]
  });

  env.reads[0].reject(new Error("Network failure"));
  await settle();

  assert.ok(hook.render().error);

  hook.render().retry();
  hook.render();

  assert.equal(env.reads.length, 2);

  env.reads[1].resolve({ "10": true });
  await settle();

  assert.equal(hook.render().error, "");
  assert.equal(hook.render().statuses["10"], true);
});

test("disabled bookmarks avoid network requests", () => {
  const env = environment();

  const hook = env.mount({
    viewerId: "1",
    postIds: ["10"],
    enabled: false
  });

  assert.equal(hook.render().enabled, false);
  assert.equal(env.reads.length, 0);
});

test("unmount cancels active requests", () => {
  const env = environment();

  const hook = env.mount({
    viewerId: "1",
    postIds: ["10"]
  });

  hook.unmount();

  assert.equal(env.reads[0].signal.aborted, true);
});
