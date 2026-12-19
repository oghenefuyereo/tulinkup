"use client";
import {useEffect,useRef,useState} from "react";
import Link from "next/link";
import {useRouter} from "next/navigation";
import {useAuth} from "@/context/AuthContext";
import {COURSES_ENABLED,COURSE_FORMATS,courseRequest,uploadCoursePdf} from "@/lib/coursesClient";
import {uploadVideoFile} from "@/components/feed/communityVideoApi";
import {ActivityBuilder} from "./CourseActivities";
import {ScheduleEditor,Agenda} from "./CourseSessions";
import CourseVideoPreview from "./CourseVideoPreview";
import CourseCaptionEditor from "./CourseCaptionEditor";
import {CourseApproval,CourseAnalytics} from "./CoursePhase14";
import {MarketplaceEditor} from "./CourseMarketplace";
import {Gradebook} from "./CourseAssessment";

const panel="rounded-2xl border border-[#e3e7ef] bg-white p-4 sm:p-6";
const field="w-full rounded-xl border border-[#dbe2ee] bg-white px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#26469b]";
const muted="text-sm leading-6 text-[#68758c]";
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function Notice({children,error=false}){return <p role={error?"alert":"status"} className={"rounded-xl px-3 py-2.5 text-sm "+(error?"bg-red-50 text-red-800":"bg-[#edf1fa] text-[#173472]")}>{children}</p>;}
function Field({label,children}){return <label className="grid gap-1.5 text-sm font-semibold text-[#263853]">{label}{children}</label>;}
function SmallButton({children,onClick,disabled=false,label}){return <button type="button" aria-label={label} disabled={disabled} onClick={onClick} className="rounded-lg border border-[#dbe2ee] px-2.5 py-2 text-sm font-semibold text-[#26469b] hover:bg-[#edf1fa] disabled:opacity-40">{children}</button>;}
function ModuleForm({module,onCancel,onSave,disabled}){
  const [title,setTitle]=useState(module?.title??""),[description,setDescription]=useState(module?.description??"");
  return <form className="space-y-3 rounded-xl border border-[#dbe2ee] p-4" onSubmit={async e=>{e.preventDefault();if(await onSave(module?"module_edit":"module_add",{moduleId:module?.moduleId??crypto.randomUUID(),title,description}))onCancel();}}>
    <h3 className="font-bold text-[#173472]">{module?"Edit module":"Add module"}</h3>
    <Field label="Module title"><input required maxLength={150} className={field} value={title} disabled={disabled} onChange={e=>setTitle(e.target.value)} placeholder="e.g. Design principles"/></Field>
    <Field label="Description (optional)"><textarea className={field} rows={2} maxLength={1000} value={description} disabled={disabled} onChange={e=>setDescription(e.target.value)}/></Field>
    <div className="flex gap-2"><button disabled={disabled} className="btn-primary">Save module</button><button type="button" onClick={onCancel} disabled={disabled} className="btn-secondary">Cancel</button></div>
  </form>;
}
function LessonAddForm({moduleId,onCancel,onSave,disabled}){
  const [title,setTitle]=useState("");
  return <form className="space-y-3 rounded-xl border border-[#dbe2ee] p-3" onSubmit={async e=>{e.preventDefault();const lessonId=crypto.randomUUID();if(await onSave("lesson_add",{moduleId,lessonId,title,body:""},lessonId))onCancel();}}>
    <Field label="Lesson title"><input required maxLength={150} value={title} onChange={e=>setTitle(e.target.value)} disabled={disabled} className={field} placeholder="e.g. The colour wheel"/></Field>
    <div className="flex gap-2"><button disabled={disabled} className="btn-primary">Add lesson</button><button type="button" onClick={onCancel} disabled={disabled} className="btn-secondary">Cancel</button></div>
  </form>;
}
function LessonDetails({lesson,onSave,disabled}){
  const [title,setTitle]=useState(lesson.title),[body,setBody]=useState(lesson.body);
  return <form className="space-y-4" onSubmit={e=>{e.preventDefault();void onSave("lesson_edit",{lessonId:lesson.lessonId,title,body});}}>
    <Field label="Lesson title"><input className={field} required maxLength={150} value={title} disabled={disabled} onChange={e=>setTitle(e.target.value)}/></Field>
    <Field label="Lesson notes"><textarea className={field} rows={7} maxLength={10000} value={body} disabled={disabled} onChange={e=>setBody(e.target.value)} placeholder="Write the explanation, activities or lesson notes."/></Field>
    <button disabled={disabled} className="btn-primary">Save lesson</button>
  </form>;
}
function LinkMaterials({lesson,onSave,disabled}){
  const [title,setTitle]=useState(""),[url,setUrl]=useState("");
  return <div className="space-y-3">
    <h3 className="text-base font-bold text-[#173472]">Resource links</h3>
    {lesson.links.map(link=><div key={link.linkId} className="flex items-center justify-between gap-2 rounded-xl border border-[#e3e7ef] p-3">
      <a href={link.url} target="_blank" rel="noopener noreferrer" className="break-words font-semibold text-[#26469b]">{link.title}</a>
      <SmallButton disabled={disabled} onClick={()=>{if(window.confirm("Remove this resource link?"))void onSave("link_delete",{lessonId:lesson.lessonId,linkId:link.linkId});}}>Remove</SmallButton>
    </div>)}
    <form className="grid gap-2" onSubmit={async e=>{e.preventDefault();if(await onSave("link_add",{lessonId:lesson.lessonId,linkId:crypto.randomUUID(),title,url})){setTitle("");setUrl("");}}}>
      <Field label="Resource title"><input className={field} value={title} disabled={disabled} onChange={e=>setTitle(e.target.value)} maxLength={150} required placeholder="e.g. Design reference slides"/></Field>
      <Field label="HTTPS link"><input type="url" className={field} value={url} disabled={disabled} onChange={e=>setUrl(e.target.value)} maxLength={2000} required placeholder="https://…"/></Field>
      <button disabled={disabled} className="btn-secondary">Add resource link</button>
    </form>
  </div>;
}
function MediaPanel({lesson,path,disabled,run,refresh}){
  const [progress,setProgress]=useState(null),[preview,setPreview]=useState(null),[download,setDownload]=useState(null);
  const [videoFile,setVideoFile]=useState(null),[pdfFile,setPdfFile]=useState(null);
  const video=lesson.media.filter(m=>m.kind==="video");
  const pdf=lesson.media.filter(m=>m.kind==="pdf");
  const activeVideo=video.some(m=>!["failed","deleted"].includes(m.state));
  const stateLabel={reserved:"Preparing",uploading:"Processing / awaiting upload",ready:"Ready",cleanup:"Removing",failed:"Upload failed"};
  const accessPath=m=>path+"/media/"+m.mediaId+"/access";
  async function addVideo(){
    if(!videoFile)return;
    const file=videoFile;
    if(file.size>500*1024*1024||file.size<1){await run(async()=>{throw new Error("Choose a video up to 500 MiB.");});return;}
    if(await run(async signal=>{
      setProgress(0);
      const result=await courseRequest(path+"/video",{method:"POST",body:{sizeBytes:file.size,title:file.name.slice(0,150)},signal:AbortSignal.any([signal,AbortSignal.timeout(30000)])});
      await uploadVideoFile(result.uploadUrl,file,signal,setProgress);
      refresh();
    },"Video uploaded. Mux is processing it."))setVideoFile(null);
    setProgress(null);
  }
  async function addPdf(){
    if(!pdfFile)return;
    if(pdfFile.size>3*1024*1024||pdfFile.size<1){await run(async()=>{throw new Error("Choose a PDF up to 3 MiB.");});return;}
    if(await run(signal=>uploadCoursePdf(path+"/pdf",pdfFile,AbortSignal.any([signal,AbortSignal.timeout(60000)])),"PDF attached."))setPdfFile(null);
  }
  function remove(m){
    if(!window.confirm("Remove this course material?"))return;
    if(preview===m.mediaId)setPreview(null);
    if(download?.mediaId===m.mediaId)setDownload(null);
    void run(signal=>courseRequest(path+"/media/"+m.mediaId+"/remove",{method:"POST",body:{},signal:AbortSignal.any([signal,AbortSignal.timeout(25000)])}),"Removal requested.");
  }
  function mediaRow(m){
    return <div key={m.mediaId} className="space-y-3 rounded-xl border border-[#e3e7ef] p-3">
      <div className="flex flex-wrap justify-between gap-2"><div className="min-w-0"><p className="break-words font-semibold text-[#173472]">{m.title}</p><p className={muted}>{stateLabel[m.state]??m.state}{m.durationSeconds? " · "+Math.ceil(m.durationSeconds/60)+" min":""}</p></div>
        {m.state!=="cleanup"&&<SmallButton disabled={disabled} onClick={()=>remove(m)}>Remove</SmallButton>}</div>
      {m.state==="ready"&&m.kind==="video"&&<><SmallButton disabled={disabled} onClick={()=>setPreview(v=>v===m.mediaId?null:m.mediaId)}>{preview===m.mediaId?"Close preview":"Preview video"}</SmallButton>{preview===m.mediaId&&<CourseVideoPreview path={accessPath(m)} learningPath={path+"/media/"+m.mediaId+"/learning"} draft/>}<CourseCaptionEditor path={path+"/media/"+m.mediaId+"/learning"} disabled={disabled} changed={()=>setPreview(null)}/></>}
      {m.state==="ready"&&m.kind==="pdf"&&<>
        <SmallButton disabled={disabled} onClick={()=>void run(async signal=>{const data=await courseRequest(accessPath(m),{signal:AbortSignal.any([signal,AbortSignal.timeout(25000)])});setDownload({mediaId:m.mediaId,url:data.downloadUrl});},null,false)}>Get download link</SmallButton>
        {download?.mediaId===m.mediaId&&<a href={download.url} target="_blank" rel="noopener noreferrer" className="ml-2 font-semibold text-[#26469b]">Download PDF</a>}
      </>}
    </div>;
  }
  return <div className="space-y-4">
    <div className="space-y-3">
      <h3 className="text-base font-bold text-[#173472]">Recorded video</h3>
      {video.map(mediaRow)}
      {!activeVideo&&<><Field label="Video file (up to 500 MiB)"><input type="file" accept="video/*" disabled={disabled} className={field} onChange={e=>setVideoFile(e.target.files?.[0]??null)}/></Field><button type="button" disabled={disabled||!videoFile} onClick={addVideo} className="btn-secondary">Upload video</button></>}
      {progress!==null&&<div role="status" className="space-y-1"><progress value={progress} max={100} className="w-full"/><p className={muted}>Uploading: {progress}%</p></div>}
      {activeVideo&&video.some(v=>v.state!=="ready")&&<button type="button" disabled={disabled} onClick={refresh} className="text-sm font-semibold text-[#26469b]">Check status</button>}
    </div>
    <div className="space-y-3 border-t border-[#e3e7ef] pt-4">
      <h3 className="text-base font-bold text-[#173472]">Downloadable PDFs</h3>
      {pdf.map(mediaRow)}
      <Field label="Select PDF (up to 3 MiB)"><input type="file" accept="application/pdf,.pdf" className={field} disabled={disabled} onChange={e=>setPdfFile(e.target.files?.[0]??null)}/></Field>
      <button type="button" disabled={disabled||!pdfFile} onClick={addPdf} className="btn-secondary">Attach PDF</button>
    </div>
  </div>;
}
function Builder({courseId}){
  const router=useRouter();
  const [selected,setSelected]=useState(null),[state,setState]=useState(null),[version,setVersion]=useState(0);
  const [editor,setEditor]=useState(null),[adding,setAdding]=useState(null),[busy,setBusy]=useState(false);
  const [notice,setNotice]=useState(""),[error,setError]=useState("");
  const [editingActivity,setEditingActivity]=useState(null);
  const operation=useRef(null);
  const base="/"+courseId;
  const key=selected??"";
  const data=state?.data,lesson=state?.key===key?data?.lesson:null;
  const fresh=state?.key===key&&state?.version===version&&!state?.error;
  function refresh(){setVersion(v=>v+1);}
  useEffect(()=>{
    const ctrl=new AbortController();
    courseRequest(base+"/builder"+(selected?"?lessonId="+selected:""),{signal:AbortSignal.any([ctrl.signal,AbortSignal.timeout(25000)])})
      .then(result=>{if(!ctrl.signal.aborted)setState({key,version,data:result});})
      .catch(err=>{if(!ctrl.signal.aborted)setState({key,version,error:err.message});});
    return()=>ctrl.abort();
  },[base,key,selected,version]);
  const pending=lesson?.media?.some(m=>["reserved","uploading","cleanup"].includes(m.state))===true;
  useEffect(()=>{if(!pending||busy)return;const timer=setTimeout(()=>setVersion(v=>v+1),15000);return()=>clearTimeout(timer);},[pending,busy,version]);
  useEffect(()=>()=>operation.current?.abort(),[]);
  async function run(work,message,reload=true){
    if(operation.current)return false;
    const ctrl=new AbortController();operation.current=ctrl;setBusy(true);setError("");setNotice("");
    try{await work(ctrl.signal);if(ctrl.signal.aborted)return false;if(message)setNotice(message);if(reload)refresh();return true;}
    catch(err){if(!ctrl.signal.aborted){setError(err.message);if(reload)refresh();}return false;}
    finally{if(operation.current===ctrl){operation.current=null;setBusy(false);}}
  }
  function apply(action,values,nextLesson){
    return run(async signal=>{
      await courseRequest(base+"/content",{method:"POST",body:{revision:data.revision,action,data:values},signal:AbortSignal.any([signal,AbortSignal.timeout(25000)])});
      if(nextLesson!==undefined)setSelected(nextLesson);
    },"Course content saved.");
  }
  function publish(){
    if(!window.confirm(data.course.format!=="self_paced"?"Publish for free, reserve all dates and notify enrolled learners? Save all lesson changes first.":"Publish this saved course for free? Verified students and tutors can enrol. Save any unfinished edits first."))return;
    void run(async signal=>{
      await courseRequest(base+"/publication",{method:"POST",body:{publish:true,revision:data.course.revision,contentRevision:data.revision},signal:AbortSignal.any([signal,AbortSignal.timeout(25000)])});
      router.replace("/courses/"+courseId);
    },null,false);
  }
  const disabled=busy||!fresh||Boolean(editingActivity);
  return <div className="space-y-4">
    <header className={panel}>
      <Link href="/courses" className="text-sm font-semibold text-[#26469b]">← My courses</Link>
      <h1 className="mt-3 break-words text-2xl font-extrabold text-[#173472]">{data?.course?.title??"Course builder"}</h1>
      {data&&<p className={muted}>{COURSE_FORMATS[data.course.format]?.label} · Private draft</p>}
      {data&&<>
        {data.course.format!=="self_paced"&&<p className={muted}>Schedule sessions inside lessons. Up to 24 learners can enrol before the first session starts. {data.course.format==="hybrid"?"Include at least one ready recorded video.":""}</p>}
        <CourseApproval base={base} version={version} disabled={disabled||pending||Boolean(editor||adding)} publish={publish} run={run}/>
      </>}
    </header>
    <Agenda items={data?.sessions} draft/>
    {data&&<Gradebook base={base} owner/>}
    {data&&<CourseAnalytics base={base}/>}
    {data&&<MarketplaceEditor base={base} lesson={lesson} disabled={disabled} run={run} revision={version}/>}
    {notice&&<Notice>{notice}</Notice>}
    {error&&<Notice error>{error}</Notice>}
    {state?.error?<section className={panel}><Notice error>{state.error}</Notice><button className="btn-secondary mt-3" onClick={()=>{setEditingActivity(null);setSelected(null);refresh();}}>Refresh builder</button></section>:null}
    {!data&&!state?.error&&<Notice>Loading course content…</Notice>}
    {data&&<>
      <section className={panel+" space-y-4"}>
        <div className="flex flex-wrap justify-between gap-2"><h2 className="text-xl font-extrabold text-[#173472]">Course outline</h2>
          <button disabled={disabled||Boolean(editor)} onClick={()=>setEditor({key:"new"})} className="btn-primary">Add module</button></div>
        {editor&&<ModuleForm key={editor.key} module={editor.module} disabled={disabled} onCancel={()=>setEditor(null)} onSave={apply}/>}
        {data.modules.length===0&&<p className={muted}>Add your first module to organize lessons.</p>}
        {data.modules.map((module,index)=><article key={module.moduleId} className="rounded-xl border border-[#dbe2ee] p-3 sm:p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0"><h3 className="break-words font-bold text-[#173472]">{index+1}. {module.title}</h3>{module.description&&<p className={muted+" break-words"}>{module.description}</p>}</div>
            <div className="flex flex-wrap gap-1">
              <SmallButton label="Move module up" disabled={disabled||index===0} onClick={()=>apply("module_move",{moduleId:module.moduleId,direction:"up"})}>↑</SmallButton>
              <SmallButton label="Move module down" disabled={disabled||index===data.modules.length-1} onClick={()=>apply("module_move",{moduleId:module.moduleId,direction:"down"})}>↓</SmallButton>
              <SmallButton disabled={disabled||Boolean(editor)} onClick={()=>setEditor({key:module.moduleId,module})}>Edit</SmallButton>
              <SmallButton disabled={disabled||module.lessons.length>0} onClick={()=>{if(window.confirm("Delete this empty module?"))void apply("module_delete",{moduleId:module.moduleId});}}>Delete</SmallButton>
            </div>
          </div>
          <div className="mt-3 space-y-2">
            {module.lessons.map((item,i)=><div key={item.lessonId} className={"flex flex-wrap items-center justify-between gap-2 rounded-lg border p-2 "+(selected===item.lessonId?"border-[#26469b] bg-[#edf1fa]":"border-[#edf0f5]")}>
              <button type="button" disabled={disabled} onClick={()=>{setSelected(item.lessonId);setError("");setNotice("");}} className="min-w-0 flex-1 break-words text-left text-sm font-semibold text-[#173472]">{i+1}. {item.title}</button>
              <div className="flex gap-1">
                <SmallButton label="Move lesson up" disabled={disabled||i===0} onClick={()=>apply("lesson_move",{lessonId:item.lessonId,direction:"up"})}>↑</SmallButton>
                <SmallButton label="Move lesson down" disabled={disabled||i===module.lessons.length-1} onClick={()=>apply("lesson_move",{lessonId:item.lessonId,direction:"down"})}>↓</SmallButton>
              </div>
            </div>)}
            {adding===module.moduleId?<LessonAddForm moduleId={module.moduleId} disabled={disabled} onCancel={()=>setAdding(null)} onSave={apply}/>:<SmallButton disabled={disabled||Boolean(adding)} onClick={()=>setAdding(module.moduleId)}>+ Add lesson</SmallButton>}
          </div>
        </article>)}
      </section>
      {selected&&!lesson&&!state?.error&&<Notice>Loading lesson…</Notice>}
      {lesson&&<section className={panel+" space-y-5"}>
        <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="text-xl font-extrabold text-[#173472]">Lesson content</h2>
          <SmallButton disabled={disabled||data.sessions?.some(s=>s.lessonId===lesson.lessonId)||Boolean(lesson.activities?.length)||lesson.links.length>0||lesson.media.length>0} onClick={()=>{if(window.confirm("Delete this lesson and its notes?"))void apply("lesson_delete",{lessonId:lesson.lessonId},null);}}>Delete lesson</SmallButton></div>
        <LessonDetails key={JSON.stringify([lesson.lessonId,lesson.title,lesson.body])} lesson={lesson} onSave={apply} disabled={disabled}/>
        {(data.course.format!=="self_paced"||data.sessions?.some(s=>s.lessonId===lesson.lessonId))&&
          <ScheduleEditor key={lesson.lessonId+":"+data.revision} session={data.sessions?.find(s=>s.lessonId===lesson.lessonId)}
            base={base} revision={data.revision} lessonId={lesson.lessonId} disabled={disabled} run={run}/>}
        <ActivityBuilder key={lesson.lessonId} lesson={lesson} revision={data.revision} path={base+"/lessons/"+lesson.lessonId}
          run={run} disabled={busy||!fresh||Boolean(editor||adding)} editing={editingActivity} setEditing={setEditingActivity}/>
        <div className="border-t border-[#e3e7ef] pt-4"><MediaPanel key={lesson.lessonId} lesson={lesson} path={base+"/lessons/"+lesson.lessonId} disabled={disabled} run={run} refresh={refresh}/></div>
        <div className="border-t border-[#e3e7ef] pt-4"><LinkMaterials key={lesson.lessonId} lesson={lesson} onSave={apply} disabled={disabled}/></div>
      </section>}
      {!selected&&data.modules.some(m=>m.lessons.length>0)&&<p className={muted}>Select a lesson to edit its content and materials.</p>}
    </>}
  </div>;
}
export default function CourseBuilder({courseId}){
  const {user,loading}=useAuth();
  if(!COURSES_ENABLED||!UUID.test(courseId??""))return <Notice error>Course builder not available.</Notice>;
  if(loading)return <Notice>Loading your account…</Notice>;
  if(!user)return <section className={panel}><p className={muted}>Sign in to open the course builder.</p><Link className="btn-primary mt-3" href="/login">Sign in</Link></section>;
  if((user.role!=="tutor"&&user.educatorApproved!==true)||!user.emailVerified||user.verificationRequired)return <Notice error>Course authoring requires approved educator access and a verified email.</Notice>;
  return <Builder key={String(user.id)+":"+courseId} courseId={courseId}/>;
}
