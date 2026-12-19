"use client";
import {useState,useEffect} from "react";
import Link from "next/link";
import {useRouter} from "next/navigation";
import {Agenda} from "./CourseSessions";
import {useAuth} from "@/context/AuthContext";
import {courseRequest,COURSE_FORMATS,COURSE_LEVELS,COURSES_ENABLED} from "@/lib/coursesClient";
import {ProgressBar,ProgressPanel,CompleteLesson} from "./CourseProgress";
import CourseWork from "./CourseWork";
import CourseNotices from "./CourseNotices";
import CourseDiscussions from "./CourseDiscussions";
import {Gradebook,MakeupPanel} from "./CourseAssessment";
import {LessonActivities} from "./CourseActivities";
import {CourseAnalytics,ReportCourse} from "./CoursePhase14";
import {CourseThumbnail,CourseRating,WishlistButton,ShareCourse,MarketplacePreviews,CourseReviews,RelatedCourses} from "./CourseMarketplace";
import CourseVideoPreview from "./CourseVideoPreview";

const panel="rounded-2xl border border-[#e3e7ef] bg-white p-4 sm:p-6";
const muted="text-sm leading-6 text-[#576782]";
const field="min-w-0 rounded-xl border border-[#ccd5e5] bg-white px-3 py-2.5 text-sm";
const heading="break-words text-2xl font-extrabold tracking-tight text-[#173472]";
const link="text-sm font-bold text-[#26469b] hover:underline";
function Feedback({error,retry}){
  return error?<div role="alert" className="space-y-3 rounded-xl bg-red-50 p-4 text-red-900"><p>{error}</p>
    {retry&&<button className="btn-secondary" onClick={retry}>Try again</button>}</div>:<p className={muted} role="status">Loading…</p>;
}
function useCourse(path,body){
  const [version,setVersion]=useState(0);
  const [result,setResult]=useState(null);
  const key=JSON.stringify([path,body,version]);
  useEffect(()=>{
    const controller=new AbortController();
    const options={signal:AbortSignal.any([controller.signal,AbortSignal.timeout(25000)])};
    if(body!==undefined){options.method="POST";options.body=JSON.parse(body);}
    courseRequest(path,options)
      .then(data=>{if(!controller.signal.aborted)setResult({key,data});})
      .catch(err=>{if(!controller.signal.aborted)setResult({key,error:err.message});});
    return ()=>controller.abort();
  },[path,body,key]);
  return {...(result?.key===key?result:{}),retry:()=>setVersion(v=>v+1)};
}
function Summary({course}){
  return <div className="space-y-1">
    <p className="break-words text-sm font-semibold text-[#26469b]">{course.subject} · {COURSE_LEVELS[course.level]}</p>
    <h3 className="break-words text-lg font-extrabold text-[#173472]">{course.title}</h3>
    <p className={muted+" break-words"}>By {course.tutorName} · {course.lessonCount} {course.lessonCount===1?"lesson":"lessons"} · {COURSE_FORMATS[course.format]?.label}</p>
  </div>;
}
export function Catalog({view}){
  const [query,setQuery]=useState("");
  const [level,setLevel]=useState("");
  const [offset,setOffset]=useState(0);
  const [term,setTerm]=useState("");
  const path="/catalog?"+new URLSearchParams({view,q:term,level,offset:String(offset)}).toString();
  const {data,error,retry}=useCourse(path);
  const learning=view==="learning",teaching=view==="teaching",wishlist=view==="wishlist";
  return <section className={panel+" space-y-4"}>
    <h2 className="text-xl font-extrabold text-[#173472]">{learning?"Enrolled courses":teaching?"Published courses":wishlist?"My wishlist":"Discover courses"}</h2>
    <form className="flex flex-wrap gap-2" onSubmit={e=>{e.preventDefault();setTerm(query.trim());setOffset(0);}}>
      <input className={field+" flex-1 basis-52"} aria-label="Search courses" type="search" maxLength={100} placeholder="Search by title, subject or tutor" value={query} onChange={e=>setQuery(e.target.value)}/>
      <select className={field} aria-label="Difficulty" value={level} onChange={e=>{setLevel(e.target.value);setOffset(0);}}>
        <option value="">Any difficulty</option>
        {Object.entries(COURSE_LEVELS).map(([value,label])=><option key={value} value={value}>{label}</option>)}
      </select>
      <button className="btn-secondary">Search</button>
    </form>
    {!data?<Feedback error={error} retry={retry}/>:<>
      {!data.courses.length&&<div className="space-y-3 py-6 text-center">
        <p className={muted}>{term||level||offset?"No courses match this page.":learning?"You have no available enrolments.":teaching?"Publish a course from its builder to see it here.":wishlist?"Save courses from Discover to find them here.":"No courses have been published yet."}</p>
        {(term||level||offset)?<button className={link} onClick={()=>{setQuery("");setTerm("");setLevel("");setOffset(0);}}>Clear filters</button>:learning&&<Link className="btn-primary" href="/courses">Discover courses</Link>}
      </div>}
      {data.courses.map(course=>{
        const base="/courses/"+course.courseId;
        return <article className="space-y-3 rounded-xl border border-[#dbe2ee] p-4" key={course.courseId}>
          <CourseThumbnail value={course.thumbnail} title={course.title}/>
          <Summary course={course}/>
          <CourseRating course={course}/>
          <ProgressBar value={course.progress}/>
          <p className={muted+" line-clamp-3 break-words"}>{course.description}</p>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-sm font-semibold text-[#16664b]">{course.isOwner?course.enrolmentCount+" enrolled":course.enrolled?"Enrolled":"Free"}</span>
            <WishlistButton key={String(course.wishlisted)} course={course} onChange={wishlist?retry:undefined}/><Link className="btn-primary" href={base+(course.enrolled?"/learn":"")}>{course.isOwner?"Manage course":course.enrolled?(course.lastLessonId?"Continue learning":"Start learning"):"View course"}</Link>
          </div>
        </article>;
      })}
      {(offset>0||data.hasMore)&&<div className="flex justify-between">
        <button className="btn-secondary" disabled={!offset} onClick={()=>setOffset(v=>v-12)}>Previous</button>
        <button className="btn-secondary" disabled={!data.hasMore} onClick={()=>setOffset(v=>v+12)}>Next</button>
      </div>}
    </>}
  </section>;
}
function Outline({modules,current,select,completed=[]}){
  return <section className={panel+" space-y-4"}>
    <h2 className="text-lg font-extrabold text-[#173472]">Course outline</h2>
    {modules.map((mod,i)=><div key={i} className="space-y-1">
      <h3 className="break-words font-bold text-[#173472]">{i+1}. {mod.title}</h3>
      <ol>{mod.lessons.map(item=><li key={item.lessonId} className={muted+" break-words"}>
        {select?<button aria-current={item.lessonId===current?"step":undefined} className={"w-full rounded-lg px-3 py-2 text-left "+(item.lessonId===current?"bg-[#edf1fa] font-bold text-[#173472]":"hover:bg-slate-50")} onClick={()=>select(item.lessonId)}>{completed.includes(item.lessonId)?"✓ ":""}{item.title}</button>:item.title}
      </li>)}</ol>
    </div>)}
  </section>;
}
function Overview({base,initialPreview}){
  const router=useRouter();
  const {data,error,retry}=useCourse(base+"/overview");
  const [busy,setBusy]=useState(false),[message,setMessage]=useState("");
  const [ratingUpdate,setRatingUpdate]=useState(null);
  if(!data)return <Feedback error={error} retry={retry}/>;
  const c=data.course;
  async function change(){
    if(busy)return;
    if(!c.isOwner&&data.sessions?.length&&!window.confirm("Reserve every live session on your schedule? You will receive meeting confirmations and reminders."))return;
    if(c.isOwner&&!window.confirm(data.sessions?.length?"Unpublishing cancels all scheduled rooms and notifies learners. Their enrolments and completed sessions are preserved. Continue?":"Return this course to drafts? Learners will lose access until you publish it again. Their enrolments will be preserved."))return;
    setBusy(true);setMessage("");
    try{
      await courseRequest(base+(c.isOwner?"/publication":"/enrol"),{method:"POST",body:c.isOwner?{publish:false,revision:c.revision,contentRevision:c.contentRevision}:{}});
      router.replace("/courses"+base+(c.isOwner?"/builder":"/learn"));
    }catch(err){setMessage(err.message);setBusy(false);}
  }
  return <>
    <header className={panel+" space-y-3"}>
      <CourseThumbnail value={c.thumbnail} title={c.title}/>
      <p className={muted+" break-words"}>{c.subject} · {COURSE_LEVELS[c.level]} · {COURSE_FORMATS[c.format]?.label}</p>
      <h1 className={heading}>{c.title}</h1>
      <p className="break-words font-semibold text-[#26469b]">By {c.tutorName}</p>
      <CourseRating course={ratingUpdate??c}/>
      <p className="whitespace-pre-wrap break-words leading-7">{c.description}</p>
      <p className={muted}>Completion: pass quizzes, {c.manualPassPercent>0?"earn at least "+c.manualPassPercent+"% on each graded assignment and project":"receive a final grade on assignments and projects"}{c.format!=="self_paced"?", and attend live classes or approved make-ups":""}.</p>
      <p className={muted}>{c.moduleCount} {c.moduleCount===1?"module":"modules"} · {c.lessonCount} {c.lessonCount===1?"lesson":"lessons"} · Free{c.isOwner?" · "+c.enrolmentCount+" enrolled":""}</p>
      <div className="flex flex-wrap gap-2">
        {(c.isOwner||c.enrolled)&&<Link href={"/courses"+base+"/learn"} className="btn-primary">{c.isOwner?"Preview lessons":c.lastLessonId?"Continue learning":"Start learning"}</Link>}
        {!c.isOwner&&!c.enrolled&&data.enrolmentClosed?<p className={muted}>Enrolment closed. This cohort is full or has started.</p>:!c.enrolled&&<button disabled={busy} onClick={change} className={c.isOwner?"btn-secondary":"btn-primary"}>{busy?"Saving…":c.isOwner?"Unpublish to edit":"Enrol for free"}</button>}
      </div>
      <div className="flex flex-wrap gap-2"><WishlistButton course={c}/><ShareCourse course={c}/>{!c.isOwner&&<ReportCourse base={base}/>}</div>
      {message&&<Feedback error={message}/>}
    </header>
    <MarketplacePreviews base={base} course={c} initialPreview={initialPreview}/>
    {(c.isOwner||c.enrolled)&&<CourseNotices key={base} base={base} owner={c.isOwner}/>}
    {(c.isOwner||c.enrolled)&&<CourseDiscussions key={base+":discussions"} base={base} lessons={data.modules.flatMap(m=>m.lessons)}/>}
    <Agenda items={data.sessions} owner={c.isOwner} refresh={retry}/>
    {c.isOwner?<><CourseAnalytics base={base}/><ProgressPanel base={base}/></>:<ProgressBar value={c.progress}/>}
    {(c.isOwner||c.enrolled)&&<Gradebook base={base} owner={c.isOwner}/>}
    {(c.isOwner||c.enrolled)&&data.sessions?.length>0&&<MakeupPanel base={base} owner={c.isOwner} sessions={data.sessions}/>}
    {(c.isOwner||c.enrolled)&&<CourseWork key={base} base={base} owner={c.isOwner}/>}
    <Outline modules={data.modules}/>
    <CourseReviews base={base} course={{...c,...ratingUpdate}} onChanged={setRatingUpdate}/>
    <RelatedCourses base={base}/>
  </>;
}
function Download({path,title}){
  const [busy,setBusy]=useState(false),[error,setError]=useState("");
  async function download(){
    setBusy(true);setError("");
    try{
      const data=await courseRequest(path);
      if(data.kind!=="pdf"||new URL(data.downloadUrl).protocol!=="https:")throw new Error("PDF unavailable.");
      const a=document.createElement("a");a.href=data.downloadUrl;a.rel="noreferrer";a.click();
    }catch(err){setError(err.message);}finally{setBusy(false);}
  }
  return <div><button disabled={busy} onClick={download} className={link+" text-left break-words"}>{busy?"Preparing PDF…":"Download "+title}</button>{error&&<Feedback error={error}/>}</div>;
}
function Study({base}){
  const [id,setId]=useState(null);
  const [progress,setProgress]=useState(null);
  const {data,error,retry}=useCourse(base+"/study",JSON.stringify(id?{lessonId:id}:{}));
  if(!data)return <Feedback error={error} retry={retry}/>;
  const {course,modules,lesson}=data;
  const items=modules.flatMap(m=>m.lessons);
  const index=items.findIndex(l=>l.lessonId===lesson.lessonId);
  function select(next){if(next!==lesson.lessonId){setProgress(null);setId(next);window.scrollTo(0,0);}}
  const mediaPath=m=>base+"/study/"+lesson.lessonId+"/media/"+m.mediaId;
  return <>
    <article className={panel+" space-y-4"} key={lesson.lessonId}>
      <Link href={"/courses"+base} className={link+" break-words"}>{course.title}</Link>
      <p className={muted}>Lesson {index+1} of {items.length}{course.isOwner?" · Tutor preview":""}</p>
      <h1 className={heading}>{lesson.title}</h1>
      <CourseNotices key={lesson.lessonId} base={base} owner={course.isOwner} lessonId={lesson.lessonId}/>
      <Agenda items={data.sessions?.filter(s=>s.lessonId===lesson.lessonId)} owner={course.isOwner}/>
      {!course.isOwner&&<MakeupPanel base={base} sessions={data.sessions} lessonId={lesson.lessonId}/>}
      {lesson.media.filter(m=>m.kind==="video").map(m=><CourseVideoPreview key={m.mediaId} path={mediaPath(m)} learningPath={base+"/lessons/"+lesson.lessonId+"/media/"+m.mediaId+"/learning"} learner={!course.isOwner} onCompletion={setProgress}/>)}
      {lesson.body&&<p className="whitespace-pre-wrap break-words leading-7">{lesson.body}</p>}
      {lesson.media.filter(m=>m.kind==="pdf").map(m=><Download key={m.mediaId} path={mediaPath(m)} title={m.title}/>)}
      {lesson.links.map((r,i)=><div key={i}><a className={link+" break-words"} href={r.url} target="_blank" rel="noopener noreferrer">{r.title} ↗</a></div>)}
      <LessonActivities base={base} items={lesson.activities} path={base+"/lessons/"+lesson.lessonId} preview={course.isOwner}/>
      <CourseDiscussions key={lesson.lessonId+":discussions"} base={base} lessonId={lesson.lessonId}/>
      {!course.isOwner&&<CompleteLesson base={base} lessonId={lesson.lessonId} progress={progress??course.progress} changed={setProgress}/>}
      <div className="flex flex-wrap justify-between gap-2 border-t border-[#dbe2ee] pt-4">
        <button className="btn-secondary" disabled={index<=0} onClick={()=>select(items[index-1].lessonId)}>Previous lesson</button>
        {index+1<items.length?<button className="btn-primary" onClick={()=>select(items[index+1].lessonId)}>Next lesson</button>:<Link className="btn-primary" href={course.isOwner?"/courses"+base:"/courses/learning"}>{course.isOwner?"Course overview":"My learning"}</Link>}
      </div>
    </article>
    <Outline modules={modules} current={lesson.lessonId} select={select} completed={(progress??course.progress)?.completed}/>
  </>;
}
export default function CourseLearning({view,courseId,initialPreview=false}){
  const {user,loading}=useAuth();
  if(!COURSES_ENABLED)return <p>Courses are unavailable.</p>;
  if(loading)return <Feedback/>;
  if(!user)return <Link href={courseId?"/login?course="+encodeURIComponent(courseId)+(initialPreview?"&preview=1":""):"/login"} className="btn-primary">Sign in to view courses</Link>;
  if(!["student","tutor"].includes(user.role)||!user.emailVerified||user.verificationRequired)return <p>Courses require a verified student or tutor account.</p>;
  if(view!=="learning"&&!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(courseId??""))return <p>Course unavailable.</p>;
  const base="/"+courseId;
  return <div className="space-y-4" key={String(user.id??user.userId)+":"+view+":"+courseId}>
    <nav className="flex gap-4"><Link href="/courses" className={link}>← Courses</Link>{view!=="learning"&&<Link href="/courses/learning" className={link}>My learning</Link>}</nav>
    {view==="learning"?<><h1 className={heading}>My learning</h1><ProgressPanel/><Catalog view="learning"/></>:view==="overview"?<Overview base={base} initialPreview={initialPreview}/>:<Study base={base}/>}
  </div>;
}
