export const COURSES_ENABLED=process.env.NEXT_PUBLIC_COURSES_ENABLED==="true";
export const COURSE_FORMATS={
  self_paced:{label:"Self-paced",description:"Recorded lessons learners can complete on their own schedule."},
  live:{label:"Live / bootcamp",description:"Instructor-led learning with scheduled live sessions."},
  hybrid:{label:"Hybrid",description:"Recorded learning combined with live instructor sessions."}
};
export const COURSE_LEVELS={all:"All levels",beginner:"Beginner",intermediate:"Intermediate",advanced:"Advanced"};
export async function courseRequest(path="",{method="GET",body,signal,keepalive=false}={}){
  const res=await fetch("/api/courses"+path,{method,cache:"no-store",credentials:"same-origin",keepalive,
    signal:signal??AbortSignal.timeout(25000),...(method==="GET"?{}:{headers:{"Content-Type":"application/json"},body:JSON.stringify(body)})});
  const data=await res.json();
  if(!res.ok||data?.success!==true)throw Object.assign(new Error(data?.message||"Courses are temporarily unavailable."),{status:res.status});
  return data;
}

export async function uploadCoursePdf(path,file,signal){
  const res=await fetch("/api/courses"+path,{method:"POST",credentials:"same-origin",cache:"no-store",
    signal:signal??AbortSignal.timeout(60000),headers:{"Content-Type":"application/pdf","X-Course-Material-Title":encodeURIComponent(file.name.slice(0,150))},body:file});
  const data=await res.json();
  if(!res.ok||data.success!==true)throw new Error(data?.message||"Unable to upload PDF.");
  return data;
}
