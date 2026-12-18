"use client";

import {useEffect,useRef,useState} from "react";
import Link from "next/link";
import {useAuth} from "@/context/AuthContext";
import CoursePortfolio from "./CoursePortfolio";
import {Catalog} from "./CourseLearning";
import {Icon} from "@/components/Icons";
import {COURSE_FORMATS,COURSE_LEVELS,courseRequest} from "@/lib/coursesClient";

const panel="rounded-2xl border border-[#e3e7ef] bg-white p-4 sm:p-6";
const muted="text-sm leading-6 text-[#68758c]";
const field="w-full rounded-xl border border-[#dbe2ee] bg-white px-3 py-2.5 text-sm text-[#17233d] focus:outline-none focus:ring-2 focus:ring-[#26469b]";
const blank={title:"",description:"",subject:"",format:"self_paced",level:"all"};

function Notice({children,error=false}){
  return <p role={error?"alert":"status"} className={"rounded-xl px-4 py-3 text-sm "+(error?"bg-red-50 text-red-800":"bg-[#edf1fa] text-[#173472]")}>{children}</p>;
}
function Field({label,children}){
  return <label className="grid gap-1.5 text-sm font-semibold text-[#263853]">{label}{children}</label>;
}
function Editor({course,onClose,onSaved}){
  const [form,setForm]=useState({
    title:course.title,description:course.description,subject:course.subject,format:course.format,level:course.level
  });
  const [busy,setBusy]=useState(false);
  const locking=useRef(false);
  const [error,setError]=useState("");
  const edit=course.revision>0;
  function change(key,value){setForm(current=>({...current,[key]:value}));}
  async function submit(event){
    event.preventDefault();
    if(locking.current)return;
    locking.current=true;setBusy(true);setError("");
    try{
      if(!form.title.trim()||!form.subject.trim())throw new Error("Enter a course title and subject.");
      const result=await courseRequest(edit?"/"+course.courseId:"",{
        method:edit?"PATCH":"POST",
        body:{...form,...(edit?{revision:course.revision}:{courseId:course.courseId})}
      });
      onSaved(result.course);
    }catch(err){setError(err.message);}
    finally{locking.current=false;setBusy(false);}
  }
  return <form className={panel+" space-y-5"} onSubmit={submit}>
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div><h2 className="text-xl font-extrabold text-[#173472]">{edit?"Edit course details":"Create a course"}</h2>
        <p className={muted}>Save a private draft. Learners cannot see it yet.</p></div>
      <button type="button" disabled={busy} onClick={onClose} className="btn-secondary">Close</button>
    </div>
    <fieldset disabled={busy} className="grid gap-4">
      <Field label="Course title"><input className={field} value={form.title} onChange={e=>change("title",e.target.value)} maxLength={150} placeholder="e.g. Introduction to graphic design" required/></Field>
      <Field label="Subject"><input className={field} value={form.subject} onChange={e=>change("subject",e.target.value)} maxLength={100} placeholder="e.g. Graphic design" required/></Field>
      <Field label="Description"><textarea className={field} value={form.description} onChange={e=>change("description",e.target.value)} maxLength={2000} rows={4} placeholder="What will learners understand or be able to do?"/></Field>
      <fieldset className="grid gap-2">
        <legend className="mb-2 text-sm font-semibold text-[#263853]">Learning format</legend>
        {Object.entries(COURSE_FORMATS).map(([value,item])=><label key={value} className={"flex cursor-pointer items-start gap-3 rounded-xl border p-3 "+(form.format===value?"border-[#26469b] bg-[#f2f5fc]":"border-[#e3e7ef]")}>
          <input className="mt-1 accent-[#26469b]" name="course-format" type="radio" checked={form.format===value} onChange={()=>change("format",value)}/>
          <span><strong className="block text-sm text-[#173472]">{item.label}</strong><span className={muted}>{item.description}</span></span>
        </label>)}
      </fieldset>
      <Field label="Difficulty level"><select className={field} value={form.level} onChange={e=>change("level",e.target.value)}>{Object.entries(COURSE_LEVELS).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select></Field>
    </fieldset>
    {error&&<Notice error>{error}</Notice>}
    <div className="flex flex-wrap justify-end gap-2">
      <button type="button" disabled={busy} onClick={onClose} className="btn-secondary">Cancel</button>
      <button disabled={busy} className="btn-primary">{busy?"Saving…":edit?"Save changes":"Save draft"}</button>
    </div>
  </form>;
}
function Workspace(){
  const [view,setView]=useState("discover");
  const [status,setStatus]=useState("draft");
  const [offset,setOffset]=useState(0);
  const [refresh,setRefresh]=useState(0);
  const [state,setState]=useState(null);
  const [editor,setEditor]=useState(null);
  const [action,setAction]=useState(null);
  const [notice,setNotice]=useState("");
  const [error,setError]=useState("");
  const mutation=useRef(false);
  const key=status+":"+offset+":"+refresh;
  const current=state?.key===key?state:null;
  const data=current?.data;
  useEffect(()=>{
    const controller=new AbortController();
    courseRequest("?status="+status+"&limit=12&offset="+offset,{signal:AbortSignal.any([controller.signal,AbortSignal.timeout(25000)])})
      .then(result=>{if(!controller.signal.aborted)setState({key,data:result});})
      .catch(err=>{if(!controller.signal.aborted)setState({key,error:err.message});});
    return ()=>controller.abort();
  },[key,status,offset]);
  function reload(){setRefresh(value=>value+1);}
  function saved(course){
    setEditor(null);setStatus("draft");setOffset(0);setNotice("Draft saved: "+course.title);setError("");reload();
  }
  async function changeStatus(course){
    if(mutation.current)return;
    mutation.current=true;setAction(course.courseId);setError("");setNotice("");
    try{
      const newStatus=course.status==="draft"?"archived":"draft";
      await courseRequest("/"+course.courseId+"/status",{method:"PATCH",body:{revision:course.revision,status:newStatus}});
      setNotice(newStatus==="archived"?"Draft archived. You can restore it anytime.":"Draft restored.");
      setOffset(0);reload();
    }catch(err){setError(err.message);}
    finally{mutation.current=false;setAction(null);}
  }
  const canManage=data?.canManage===true;
  return <div className="space-y-4">
    <header className={panel+" flex flex-wrap items-start justify-between gap-3"}>
      <div><h1 className="text-2xl font-extrabold tracking-tight text-[#173472] sm:text-3xl">Courses</h1>
        <p className={muted}>{canManage?"Create and manage structured learning experiences.":"Learn through structured courses and practical projects."}</p></div>
      {canManage&&<button disabled={Boolean(editor||action)} onClick={()=>{setNotice("");setError("");setView("drafts");setEditor({...blank,courseId:crypto.randomUUID(),revision:0});}} className="btn-primary">Create course</button>}
    </header>
    <nav aria-label="Courses" className="flex flex-wrap gap-2">
      <button className={view==="discover"?"btn-primary":"btn-secondary"} disabled={Boolean(editor||action)} onClick={()=>setView("discover")}>Discover</button>
      <button className={view==="wishlist"?"btn-primary":"btn-secondary"} disabled={Boolean(editor||action)} onClick={()=>setView("wishlist")}>Wishlist</button>
      <Link href="/courses/learning" className="btn-secondary" target={editor?"_blank":undefined}>My learning</Link>
      <button className={view==="portfolio"?"btn-primary":"btn-secondary"} disabled={Boolean(editor||action)} onClick={()=>setView("portfolio")}>My portfolio</button>
      {canManage&&<><button className={view==="drafts"?"btn-primary":"btn-secondary"} disabled={Boolean(editor||action)} onClick={()=>setView("drafts")}>My drafts</button>
        <button className={view==="teaching"?"btn-primary":"btn-secondary"} disabled={Boolean(editor||action)} onClick={()=>setView("teaching")}>Published</button></>}
    </nav>
    {current?.error&&<section className={panel}><Notice error>{current.error}</Notice><button onClick={reload} className="btn-secondary mt-3">Retry</button></section>}
    {!current&&<Notice>Loading courses…</Notice>}
    {notice&&<Notice>{notice}</Notice>}
    {error&&<Notice error>{error}</Notice>}
    {canManage&&editor&&<Editor key={editor.courseId} course={editor} onClose={()=>setEditor(null)} onSaved={saved}/>}
    {data&&view==="portfolio"&&<CoursePortfolio/>}
    {data&&view==="discover"&&<Catalog view="discover"/>}
    {data&&view==="wishlist"&&<Catalog view="wishlist"/>}
    {canManage&&view==="teaching"&&<Catalog view="teaching"/>}
    {canManage&&view==="drafts"&&<section className={panel+" space-y-4"}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-extrabold text-[#173472]">My courses</h2>
        <button disabled={Boolean(editor||action)} onClick={reload} className="text-sm font-semibold text-[#26469b]">Refresh</button>
      </div>
      <div className="flex gap-1 rounded-xl bg-[#f0f3f9] p-1" aria-label="Course status">
        {[["draft","Drafts"],["archived","Archived"]].map(([value,label])=><button key={value} aria-pressed={status===value} disabled={Boolean(editor||action)} onClick={()=>{setStatus(value);setOffset(0);setError("");}} className={"rounded-lg px-4 py-2 text-sm font-semibold "+(status===value?"bg-white text-[#173472] shadow-sm":"text-[#68758c]")}>{label}</button>)}
      </div>
      {data.courses.length===0&&<div className="py-8 text-center"><Icon name="courses" className="mx-auto mb-3 h-9 w-9 text-[#8192b3]"/><h3 className="font-bold text-[#173472]">{status==="draft"?"No course drafts":"No archived courses"}</h3><p className={muted}>{status==="draft"?"Create your first course to start preparing its learning content.":"Archived drafts can be restored here."}</p></div>}
      {data.courses.map(course=><article key={course.courseId} className="rounded-xl border border-[#e3e7ef] p-4">
        <div className="flex flex-wrap items-start gap-3">
          <div className="rounded-xl bg-[#edf1fa] p-3 text-[#26469b]"><Icon name="courses" className="h-6 w-6"/></div>
          <div className="min-w-0 flex-1"><h3 className="break-words font-bold text-[#173472]">{course.title}</h3><p className={muted+" break-words"}>{course.subject} · {COURSE_LEVELS[course.level]}</p><p className="mt-1 text-sm font-semibold text-[#26469b]">{COURSE_FORMATS[course.format]?.label}</p></div>
          <span className="rounded-full bg-[#edf1fa] px-2.5 py-1 text-xs font-semibold capitalize text-[#173472]">{course.status}</span>
        </div>
        {course.description&&<p className={muted+" mt-3 line-clamp-3 break-words whitespace-pre-line"}>{course.description}</p>}
        <div className="mt-4 flex flex-wrap gap-2">
          {course.status==="draft"&&!action&&<Link target={editor?"_blank":undefined} rel="noopener" href={"/courses/"+course.courseId+"/builder"} className="btn-primary">{editor?"Build course in new tab":"Build course"}</Link>}
          {course.status==="draft"&&<button disabled={Boolean(editor||action)} onClick={()=>{setError("");setNotice("");setEditor(course);}} className="btn-secondary">Edit details</button>}
          <button disabled={Boolean(editor||action)} onClick={()=>changeStatus(course)} className="btn-secondary">{action===course.courseId?"Saving…":course.status==="draft"?"Archive":"Restore draft"}</button>
        </div>
      </article>)}
      {(offset>0||data.hasMore)&&<div className="flex justify-between">
        <button disabled={!offset||Boolean(editor||action)} onClick={()=>setOffset(v=>Math.max(0,v-12))} className="btn-secondary">Previous</button>
        <button disabled={!data.nextOffset||Boolean(editor||action)} onClick={()=>setOffset(data.nextOffset)} className="btn-secondary">Next</button>
      </div>}
    </section>}
  </div>;
}
export default function CoursesWorkspace(){
  const {user,loading}=useAuth();
  if(loading)return <Notice>Loading your account…</Notice>;
  if(!user)return <section className={panel}><h1 className="text-2xl font-extrabold text-[#173472]">Courses</h1><p className={muted+" my-3"}>Sign in to TuLinkUp to access your learning and course authoring workspace.</p><Link href="/login" className="btn-primary">Sign in</Link></section>;
  if(!["student","tutor"].includes(user.role))return <section className={panel}><h1 className="text-xl font-bold text-[#173472]">Courses</h1><p className={muted}>Courses are available to students and tutors.</p></section>;
  if(!user.emailVerified||user.verificationRequired)return <section className={panel}><h1 className="text-xl font-bold text-[#173472]">Verify your email</h1><p className={muted+" my-3"}>Verify your email to access courses.</p><Link href="/verify-email" className="btn-primary">Verify email</Link></section>;
  return <Workspace key={user.role+":"+String(user.id??user.userId)}/>;
}
