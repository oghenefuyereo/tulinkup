// Isolated PostgreSQL-compatible smoke fixture; not a full staging or production schema.
// Run a copy from a temporary directory with @electric-sql/pglite installed; pass the codebase root.
import {PGlite} from "@electric-sql/pglite";
import fs from "node:fs";
const root=process.argv[2];
const db=new PGlite();
const exec=s=>db.exec(s);
const query=async s=>(await db.query(s)).rows[0]?.v;
await exec(`
create role anon; create role authenticated; create role service_role; create role tulinkup_backend;
create table public.users(id bigint primary key, full_name text, account_status text, email_verified_at timestamptz, role text);
create table public.learning_courses(course_id uuid primary key,tutor_id bigint,title text,description text,subject text,level text,format text,published_at timestamptz,publication_scope text,status text,revision integer,content_revision integer,updated_at timestamptz);
create table public.course_modules(module_id uuid primary key,course_id uuid,position integer);
create table public.course_lessons(lesson_id uuid primary key,module_id uuid,title text,position integer);
create table public.course_enrolments(course_id uuid,learner_id bigint,scope text,last_lesson_id uuid,last_opened_at timestamptz,primary key(course_id,learner_id,scope));
create table public.course_activities(activity_id uuid primary key,course_id uuid,lesson_id uuid,kind text,title text,instructions text,criteria text,points integer,pass_percent integer);
create table public.course_quiz_attempts(activity_id uuid,learner_id bigint,scope text,score integer);
create table public.meeting_meetings(meeting_id uuid primary key,status text);
create table public.course_live_sessions(session_id uuid primary key,course_id uuid,lesson_id uuid,scope text,meeting_id uuid,starts_at timestamptz,minutes integer);
create table public.course_live_attendance(meeting_id uuid,learner_id bigint,joined_at timestamptz);
create function public.course_require_reader(bigint,text) returns void language plpgsql as $$begin if not exists(select 1 from public.users where id=$1 and account_status='active') then raise exception 'denied' using errcode='42501'; end if; end$$;
create function public.course_require_manager(bigint) returns void language plpgsql as $$begin if not exists(select 1 from public.users where id=$1 and role='tutor') then raise exception 'denied' using errcode='42501'; end if; end$$;
create function public.course_visible(bigint,bigint) returns boolean language sql as $$select true$$;
create function public.course_readable(bigint,uuid,text,boolean) returns public.learning_courses language plpgsql as $$declare c public.learning_courses; begin perform public.course_require_reader($1,$3); select * into c from public.learning_courses where course_id=$2 and publication_scope=$3 and status='published' for share; if not found then raise exception 'missing' using errcode='P0404'; end if; if $4 and c.tutor_id<>$1 and not exists(select 1 from public.course_enrolments where course_id=$2 and learner_id=$1 and scope=$3) then raise exception 'denied' using errcode='42501'; end if; return c; end$$;
create function public.course_assert_lesson(uuid,uuid) returns void language plpgsql as $$begin if not exists(select 1 from public.course_lessons l join public.course_modules m using(module_id) where m.course_id=$1 and l.lesson_id=$2) then raise exception 'missing' using errcode='P0404'; end if; end$$;
create function public.meeting_is_eligible_user(bigint) returns boolean language sql as $$select true$$;
create function public.meeting_lock_schedules(bigint[]) returns void language sql as $$select null::void$$;
create function public.meeting_schedule_conflicts(bigint,timestamptz,timestamptz) returns boolean language sql as $$select false$$;
`);
for(const file of ["100_course_submissions.sql","101_course_progress.sql","127_course_grading_makeups.sql"]){
 try{await exec(fs.readFileSync(root+"/backend/migrations/"+file,"utf8"));console.log("APPLIED",file);}
 catch(e){console.error("MIGRATION ERROR",file,e);process.exit(1);}
}
const c="10000000-0000-4000-8000-000000000001",m="10000000-0000-4000-8000-000000000002",l="10000000-0000-4000-8000-000000000003",a="10000000-0000-4000-8000-000000000004",sub="10000000-0000-4000-8000-000000000005",sub2="10000000-0000-4000-8000-000000000006",session="10000000-0000-4000-8000-000000000007",meeting="10000000-0000-4000-8000-000000000008",scope="https://fixture.invalid";
const call=(fn,args)=>query("select public."+fn+"("+args.map(v=>v===null?"NULL":typeof v==="number"?v:"'"+v+"'").join(",")+") as v");
const expect=(condition,name)=>{if(!condition)throw new Error(name);console.log("PASS",name);};
const deny=async(fn,expected,name)=>{try{await fn();throw Error("Accepted");}catch(e){expect(e.code===expected,name+" ("+e.code+")");}};
await exec(`insert into public.users values(1,'Tutor','active',now(),'tutor'),(2,'Learner','active',now(),'student'),(3,'Other','active',now(),'student');
insert into public.learning_courses(course_id,tutor_id,title,format,status,publication_scope) values('${c}',1,'Design','live','published','${scope}');
insert into public.course_modules values('${m}','${c}',1);
insert into public.course_lessons values('${l}','${m}','Lesson',1);
insert into public.course_activities values('${a}','${c}','${l}','assignment','Design','Instructions','Criteria',100,null);
insert into public.meeting_meetings values('${meeting}','completed');
insert into public.course_live_sessions values('${session}','${c}','${l}','${scope}','${meeting}',now(),60);
`);
expect((await call("course_gradebook",[1,c,scope,0])).canEdit,"owner can set before enrolment");
await call("course_completion_policy",[1,c,scope,70]);
await exec(`insert into public.course_enrolments(course_id,learner_id,scope) values('${c}',2,'${scope}');`);
await deny(()=>call("course_completion_policy",[1,c,scope,60]),"P0409","policy locked after enrolment");
await deny(()=>call("course_gradebook",[3,c,scope,0]),"42501","unenrolled cannot view gradebook");
expect((await call("course_gradebook",[2,c,scope,0])).items[0].grades[0].state==="not_started","unsubmitted status");
await call("course_work",[2,c,scope,"submit",a,sub,"Work",null,null]);
await call("course_work",[1,c,scope,"grade",null,sub,"Feedback",null,60]);
expect((await call("course_gradebook",[2,c,scope,0])).items[0].grades[0].state==="not_passed","failing grade");
expect((await call("course_complete_lesson",[2,c,l,scope])).pending.length===2,"grade and live block completion");
expect((await call("course_work",[2,c,scope,"list",a,null,null,null,0])).items[0].canResubmit,"failing work can retry");
await call("course_work",[2,c,scope,"submit",a,sub2,"New work",null,null]);
await call("course_work",[1,c,scope,"grade",null,sub2,"Feedback",null,70]);
expect((await call("course_gradebook",[2,c,scope,0])).items[0].grades[0].state==="passed","passing grade");
expect((await call("course_complete_lesson",[2,c,l,scope])).pending.length===1,"only attendance blocks");
const makeup=(actor,action,lesson=null,req=null,ver=null,note=null,start=null,minutes=null,offset=null)=>call("course_makeup",[actor,c,scope,action,lesson,req,ver,note,start,minutes,offset]);
await makeup(2,"request",l,null,null,"Missed class");
let list=await makeup(1,"list",null,null,null,null,null,null,0);
const r=list.items[0];
await deny(()=>makeup(2,"complete",null,r.requestId,r.version,"Fake"),"42501","learner cannot approve");
await makeup(1,"schedule",null,r.requestId,r.version,"Meet in classroom",new Date(Date.now()+3600000).toISOString(),60);
list=await makeup(1,"list",null,null,null,null,null,null,0);
await deny(()=>makeup(1,"complete",null,r.requestId,r.version,"Done"),"P0409","stale version rejected");
await deny(()=>makeup(1,"complete",null,r.requestId,list.items[0].version,"Done"),"P0409","early completion denied");
await exec("UPDATE public.course_makeups SET starts_at=now()-interval '2 hours'");
await makeup(1,"complete",null,r.requestId,list.items[0].version,"Attended");
expect((await call("course_complete_lesson",[2,c,l,scope])).certificateId!==null,"makeup and passing grade unlock certificate");
expect((await call("course_gradebook",[1,c,scope,0])).items.length===1,"owner roster gradebook");
expect((await call("course_live_agenda",[c,2,scope,"false","true"]))[0].makeupState==="completed","agenda reports makeup");
await db.close();
