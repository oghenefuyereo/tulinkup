"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const calls = [];
const notifications = [];

let queryHandler;

const database = {
  async query(sql, params) {
    calls.push({ sql, params });
    return queryHandler(sql, params);
  },
  async connect() {
    return {
      query: database.query,
      release() {}
    };
  }
};

function mockModule(path, exports) {
  const filename = require.resolve(path);

  require.cache[filename] = {
    id: filename,
    filename,
    loaded: true,
    exports
  };
}

mockModule("../src/config/db", database);

mockModule("../src/realtime/messagingEvents", {
  notifyConversationUpdated(event) {
    notifications.push(event);
  },
  notifyMessageCreated() {},
  notifyMessagesRead() {},
  notifyUnreadUpdated() {}
});

const service = require(
  "../src/services/messagingService"
);

const learner = {
  userId: "2",
  role: "student"
};

test.beforeEach(() => {
  calls.length = 0;
  notifications.length = 0;

  process.env.STUDENT_COMMUNITY_ENABLED = "true";
  process.env.COMMUNITY_MESSAGING_ENABLED = "true";

  queryHandler = async () => {
    throw new Error("Unexpected database query.");
  };
});

test("disabled Community messaging rejects creation", async () => {
  process.env.COMMUNITY_MESSAGING_ENABLED = "false";

  await assert.rejects(
    service.createCommunityConversation(learner, "23"),
    { status: 403 }
  );

  assert.equal(calls.length, 0);
});

test("disabled Community feature rejects creation", async () => {
  process.env.STUDENT_COMMUNITY_ENABLED = "false";

  await assert.rejects(
    service.createCommunityConversation(learner, "23"),
    { status: 403 }
  );
});

test("administrators cannot start Community conversations", async () => {
  await assert.rejects(
    service.createCommunityConversation(
      { userId: "4", role: "admin" },
      "23"
    ),
    { status: 403 }
  );

  assert.equal(calls.length, 0);
});

test("approved tutors can create authorized Community conversations", async () => {
  queryHandler = async (sql, params) => {
    assert.match(sql, /community_create_conversation/);
    assert.deepEqual(params, ["4", "3"]);

    return {
      rows: [{
        result: {
          conversationId: "101",
          firstUserId: "3",
          secondUserId: "4",
          created: true
        }
      }]
    };
  };

  const result = await service.createCommunityConversation(
    { userId: "4", role: "tutor" },
    "3"
  );

  assert.equal(result.created, true);
  assert.equal(result.conversation.id, "101");
  assert.equal(result.conversation.student_id, "3");
  assert.equal(result.conversation.community_peer_id, "4");
  assert.equal(result.conversation.tutor_id, null);
  assert.equal(result.conversation.conversation_type, "community");
  assert.equal(notifications.length, 1);
});

test("tutor messaging requires database relationship authorization", async () => {
  queryHandler = async (sql, params) => {
    assert.match(sql, /community_create_conversation/);
    assert.deepEqual(params, ["4", "3"]);

    const error = new Error("Permission denied");
    error.code = "42501";
    throw error;
  };

  await assert.rejects(
    service.createCommunityConversation(
      { userId: "4", role: "tutor" },
      "3"
    ),
    { status: 403 }
  );

  assert.equal(calls.length, 1);
  assert.equal(notifications.length, 0);
});

test("tutor-to-student Community messaging respects database denial", async () => {
  queryHandler = async (sql, params) => {
    assert.match(sql, /community_create_conversation/);
    assert.deepEqual(params, ["4", "23"]);

    const error = new Error("Permission denied");
    error.code = "42501";
    throw error;
  };

  await assert.rejects(
    service.createCommunityConversation(
      { userId: "4", role: "tutor" },
      "23"
    ),
    { status: 403 }
  );

  assert.equal(calls.length, 1);
  assert.equal(notifications.length, 0);
});

test("student-to-tutor Community messaging respects database denial", async () => {
  queryHandler = async (sql, params) => {
    assert.match(sql, /community_create_conversation/);
    assert.deepEqual(params, ["2", "4"]);

    const error = new Error("Permission denied");
    error.code = "42501";
    throw error;
  };

  await assert.rejects(
    service.createCommunityConversation(
      learner,
      "4"
    ),
    { status: 403 }
  );

  assert.equal(calls.length, 1);
  assert.equal(notifications.length, 0);
});

test("tutors cannot message themselves", async () => {
  await assert.rejects(
    service.createCommunityConversation(
      { userId: "4", role: "tutor" },
      "4"
    ),
    { status: 400 }
  );

  assert.equal(calls.length, 0);
});

test("learners cannot message themselves", async () => {
  await assert.rejects(
    service.createCommunityConversation(learner, "2"),
    { status: 400 }
  );

  assert.equal(calls.length, 0);
});

test("database permission denial is handled securely", async () => {
  queryHandler = async () => {
    const error = new Error("Permission denied");
    error.code = "42501";
    throw error;
  };

  await assert.rejects(
    service.createCommunityConversation(learner, "23"),
    { status: 403 }
  );

  assert.equal(notifications.length, 0);
});

test("approved Community conversation creates canonical participants", async () => {
  queryHandler = async (sql, params) => {
    assert.match(sql, /community_create_conversation/);
    assert.deepEqual(params, ["23", "2"]);

    return {
      rows: [{
        result: {
          conversationId: "100",
          firstUserId: "2",
          secondUserId: "23",
          created: true
        }
      }]
    };
  };

  const result =
    await service.createCommunityConversation(
      { userId: "23", role: "student" },
      "2"
    );

  assert.equal(result.conversation.id, "100");
  assert.equal(result.conversation.student_id, "2");
  assert.equal(result.conversation.community_peer_id, "23");
  assert.equal(result.conversation.tutor_id, null);
  assert.equal(result.conversation.conversation_type, "community");

  assert.equal(notifications.length, 1);
});

test("existing Community conversations are reused", async () => {
  queryHandler = async () => ({
    rows: [{
      result: {
        conversationId: "100",
        created: false
      }
    }]
  });

  const result =
    await service.createCommunityConversation(
      learner,
      "23"
    );

  assert.equal(result.created, false);
  assert.equal(result.conversation.id, "100");
  assert.equal(notifications.length, 0);
});

test("disabled flag excludes Community conversations in membership query", async () => {
  process.env.COMMUNITY_MESSAGING_ENABLED = "false";

  queryHandler = async sql => {
    assert.match(
      sql,
      /FALSE\s+AND c\.conversation_type = 'community'/
    );

    assert.match(
      sql,
      /c\.conversation_type = 'tutoring'/
    );

    return { rowCount: 0, rows: [] };
  };

  await assert.rejects(
    service.getConversation(learner, "100"),
    { status: 404 }
  );
});

test("sending requires an eligible Community relationship", async () => {
  const conversation = {
    id: "100",
    student_id: "2",
    tutor_id: null,
    community_peer_id: "23",
    conversation_type: "community",
    last_read_message_id: null
  };

  queryHandler = async sql => {
    if (
      sql === "BEGIN" ||
      sql === "ROLLBACK" ||
      sql.includes("pg_advisory_xact_lock")
    ) {
      return { rows: [], rowCount: 0 };
    }

    if (sql.includes("cp.last_read_message_id")) {
      return {
        rows: [conversation],
        rowCount: 1
      };
    }

    if (sql.includes("community_can_message")) {
      return {
        rows: [{ allowed: false }],
        rowCount: 1
      };
    }

    throw new Error("Unexpected query: " + sql);
  };

  await assert.rejects(
    service.sendMessage(learner, "100", {
      body: "Hello",
      clientMessageId:
        "18527469-cc04-4bef-839e-674e031c8772"
    }),
    { status: 403 }
  );

  assert.ok(
    calls.some(call => call.sql === "ROLLBACK")
  );

  assert.equal(
    calls.some(call =>
      call.sql.includes("INSERT INTO public.messages")
    ),
    false
  );

  const locks = calls
    .filter(call =>
      call.sql.includes("pg_advisory_xact_lock")
    )
    .map(call => call.params[0]);

  assert.deepEqual(locks, [
    "messaging:2:23",
    "community-follow:2:23"
  ]);
});
