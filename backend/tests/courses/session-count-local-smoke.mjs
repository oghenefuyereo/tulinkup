// Run with @electric-sql/pglite installed in an isolated temporary directory.
import { PGlite } from "@electric-sql/pglite";
import fs from "node:fs";
import assert from "node:assert/strict";
const db = new PGlite();
const root = process.argv[2];
await db.exec(`
CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role; CREATE ROLE tulinkup_backend;
CREATE TABLE tutor_profiles(user_id bigint);
CREATE TABLE bookings(id bigint, tutor_id bigint, status text);
CREATE TABLE group_classes(id bigint, tutor_id bigint, status text);
CREATE TABLE learning_courses(course_id uuid, tutor_id bigint);
CREATE TABLE course_live_sessions(course_id uuid, meeting_id uuid, scope text);
CREATE TABLE meeting_meetings(meeting_id uuid, host_id bigint, status text);
INSERT INTO tutor_profiles VALUES (1),(2),(3);
INSERT INTO bookings VALUES (1,1,'completed'),(2,1,'completed'),(3,1,'accepted'),(4,1,'cancelled'),(5,2,'completed');
INSERT INTO group_classes VALUES (1,1,'completed'),(2,1,'live'),(3,1,'cancelled'),(4,2,'completed');
INSERT INTO learning_courses VALUES ('00000000-0000-0000-0000-000000000001',1),('00000000-0000-0000-0000-000000000002',2);
INSERT INTO meeting_meetings SELECT ('00000000-0000-0000-0000-00000000000'||n)::uuid, CASE WHEN n=6 THEN 2 ELSE 1 END,
  CASE WHEN n=2 THEN 'scheduled' WHEN n=3 THEN 'cancelled' ELSE 'completed' END FROM generate_series(1,7) n;
INSERT INTO course_live_sessions SELECT '00000000-0000-0000-0000-000000000001',meeting_id,
  CASE WHEN right(meeting_id::text,1)='4' THEN 'https://other.invalid' ELSE 'https://stage.invalid' END
  FROM meeting_meetings WHERE right(meeting_id::text,1) IN ('1','2','3','4','6');
INSERT INTO course_live_sessions VALUES ('00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000006','https://stage.invalid');
`);
await db.exec(fs.readFileSync(root+"/backend/migrations/133_tutor_completed_sessions.sql","utf8"));
await db.exec(fs.readFileSync(root+"/backend/tests/courses/133_tutor_completed_sessions_assertions.sql","utf8"));
const count = async (t, scope="https://stage.invalid") => Number((await db.query("select public.tutor_completed_session_count($1,$2) as n",[t,scope])).rows[0].n);
await db.exec("SET ROLE tulinkup_backend");
assert.equal(await count(1),4);
assert.equal(await count(1,"https://other.invalid"),4);
assert.equal(await count(2),3);
assert.equal(await count(3),0);
await db.exec("RESET ROLE; SET ROLE anon");
await assert.rejects(() => count(1), {code:"42501"});
await db.exec("RESET ROLE; UPDATE bookings SET status='completed' WHERE id=3");
assert.equal(await count(1),5);
console.log("Session count local assertions passed");
await db.close();
