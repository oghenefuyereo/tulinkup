"use strict";

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const errors = {
  "22023": [400, "Check the course information."],
  "42501": [403, "Course access is unavailable."],
  P0404: [404, "Course not found."],
  P0409: [409, "The course has changed. Refresh before retrying."],
};
class CourseError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
function mapCourseError(error) {
  if (error instanceof CourseError) return error;
  const known=Object.hasOwn(errors,error?.code)?errors[error.code]:null;
  return new CourseError(...(known??[503,"Courses are temporarily unavailable. Refresh before retrying."]));
}
const invalid=()=>{throw new CourseError(400,"Check the course information.");};
function actor(user, writing=false) {
  const id=user?.userId;
  if (!["student","tutor"].includes(user?.role) || (writing && user.role!=="tutor" && user.educatorApproved!==true) ||
      !["string","number"].includes(typeof id) || (typeof id==="number"&&!Number.isSafeInteger(id)) ||
      !/^[1-9][0-9]{0,18}$/.test(String(id)) || BigInt(id)>9223372036854775807n)
    throw new CourseError(403,"Course access is unavailable.");
  return String(id);
}
function object(value, required, optional=[]) {
  if(!value||typeof value!=="object"||Array.isArray(value)||
    required.some(k=>!Object.hasOwn(value,k))||
    Object.keys(value).some(k=>!required.includes(k)&&!optional.includes(k))) invalid();
}
function text(value,min,max) {
  if(typeof value!=="string"||value.length>max||value.trim().length<min||value.includes("\0"))invalid();
  return value.trim();
}
function choice(value,values){if(!values.includes(value))invalid();return value;}
function uuid(value){if(typeof value!=="string"||!uuidPattern.test(value))invalid();return value.toLowerCase();}
function revision(value,min){if(!Number.isInteger(value)||value<min||value>2147483647)invalid();return value;}
function queryInt(value,min,max,fallback){
  if(value===undefined)return fallback;
  if(typeof value!=="string"||! /^(0|[1-9][0-9]{0,5})$/.test(value))invalid();
  const n=Number(value);if(n<min||n>max)invalid();return n;
}
const RPC=Object.freeze({
  workspace:"SELECT public.course_workspace($1::bigint,$2::text,$3::integer,$4::integer) AS result",
  save:"SELECT public.course_save_draft($1::bigint,$2::uuid,$3::integer,$4::text,$5::text,$6::text,$7::text,$8::text) AS result",
  status:"SELECT public.course_set_draft_status($1::bigint,$2::uuid,$3::integer,$4::text) AS result"
});
function createCourseDraftService({database}) {
  async function run(name,params) {
    try {
      const result=await database.query({text:RPC[name],values:params,query_timeout:10000});
      if(result.rowCount!==1||!result.rows[0]?.result||typeof result.rows[0].result!=="object"||Array.isArray(result.rows[0].result))
        throw new CourseError(503,"Courses are temporarily unavailable.");
      return result.rows[0].result;
    } catch(error) {throw mapCourseError(error);}
  }
  const draft=(b)=>[text(b.title,1,150),text(b.description,0,2000),text(b.subject,1,100),
    choice(b.format,["self_paced","live","hybrid"]),choice(b.level,["all","beginner","intermediate","advanced"])];
  return {
    workspace(user,q={}) {
      const id=actor(user);object(q,[],["status","limit","offset"]);
      return run("workspace",[id,choice(q.status??"draft",["draft","archived"]),queryInt(q.limit,1,30,12),queryInt(q.offset,0,100000,0)]);
    },
    create(user,b) {
      const id=actor(user,true);object(b,["courseId","title","description","subject","format","level"]);
      return run("save",[id,uuid(b.courseId),0,...draft(b)]);
    },
    update(user,courseId,b) {
      const id=actor(user,true);object(b,["revision","title","description","subject","format","level"]);
      return run("save",[id,uuid(courseId),revision(b.revision,1),...draft(b)]);
    },
    setStatus(user,courseId,b) {
      const id=actor(user,true);object(b,["revision","status"]);
      return run("status",[id,uuid(courseId),revision(b.revision,1),choice(b.status,["draft","archived"])]);
    }
  };
}
module.exports={createCourseDraftService,mapCourseError,CourseError,actor,object,text,uuid,revision,choice,invalid};
