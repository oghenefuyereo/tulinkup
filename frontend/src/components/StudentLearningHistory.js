"use client";

import {useEffect,useState} from "react";
import Link from "next/link";
import {Icon} from "@/components/Icons";
import {COURSES_ENABLED,courseRequest,COURSE_FORMATS} from "@/lib/coursesClient";
import {courseHistory,mergeCourseHistory,historyDate} from "@/lib/learningHistory.mjs";

const link = "text-sm font-bold text-[#26469b] hover:underline";
const muted = "text-sm text-[#68758c]";
const button = "rounded-lg border border-[#dbe2ed] px-3 py-2 text-sm font-semibold text-[#26469b] hover:bg-slate-50 disabled:opacity-50";
const emptyPage = {items:[],hasMore:false};

function useSessionHistory(kind) {
  const [version,setVersion] = useState(0);
  const [result,setResult] = useState(null);
  useEffect(()=>{
    const controller = new AbortController();
    (async()=>{
      try {
        const response = await fetch("/api/profile/student/learning-history?kind="+kind,{
          cache:"no-store",credentials:"same-origin",signal:AbortSignal.any([controller.signal,AbortSignal.timeout(35000)]),
        });
        const data = await response.json();
        if (!response.ok || data?.success!==true || !Array.isArray(data.items)) throw Error(data?.message || "History unavailable.");
        if (!controller.signal.aborted) setResult({version,items:data.items});
      } catch {
        if (!controller.signal.aborted) setResult({version,error:true});
      }
    })();
    return ()=>controller.abort();
  },[kind,version]);
  return {...(result?.version===version?result:{}),retry:()=>setVersion(v=>v+1)};
}

function useCourseHistory() {
  const [request,setRequest]=useState({offset:0,version:0});
  const [result,setResult]=useState(null);
  useEffect(()=>{
    if (!COURSES_ENABLED) return;
    const controller = new AbortController();
    const {offset,version}=request;
    courseRequest("/catalog?view=learning&offset="+offset,{signal:AbortSignal.any([controller.signal,AbortSignal.timeout(30000)])})
      .then(data=>{
        const items=courseHistory(data.courses);
        if (!controller.signal.aborted) setResult(previous=>({offset,version,items:mergeCourseHistory(offset?previous?.items??[]:[],items),hasMore:data.hasMore===true}));
      })
      .catch(()=>{
        if (!controller.signal.aborted) setResult(previous=>({offset,version,items:offset?previous?.items??[]:[],hasMore:offset>0,error:true}));
      });
    return ()=>controller.abort();
  },[request]);
  const loading=COURSES_ENABLED&&(result?.offset!==request.offset||result?.version!==request.version);
  return {...(result??emptyPage),loading,disabled:!COURSES_ENABLED,
    retry:()=>setRequest(p=>({...p,version:p.version+1})),
    more:()=>setRequest(p=>({...p,offset:p.offset+12})),
    refresh:()=>setRequest(p=>({offset:0,version:p.version+1}))};
}

function HistoryRow({item,kind}) {
  const isCourse=kind==="course";
  const date=historyDate(item,kind==="tutoring");
  return <li className="space-y-2 border-t border-[#e5e9f0] py-3">
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div className="min-w-0">
        <h4 className="break-words font-bold">{item.title}</h4>
        <p className={muted+" break-words"}>With {item.tutor}</p>
      </div>
      <span className={"rounded-lg px-2 py-1 text-xs font-semibold "+(item.completed?"bg-green-50 text-green-800":"bg-slate-100 text-slate-700")}>{item.status}</span>
    </div>
    <p className={muted}>{isCourse?COURSE_FORMATS[item.format]?.label:item.duration?item.duration+" minutes":""}{date&&(isCourse?" · Last opened ":item.duration?" · ":"")+date}</p>
    {item.progress&&<div className="space-y-1">
      <p className={muted}>{item.progress.done} of {item.progress.total} lessons complete · {item.progress.percent}%</p>
      <progress aria-label={"Progress for "+item.title} className="h-2 w-full accent-[#26469b]" value={item.progress.percent} max={100}/>
    </div>}
    {isCourse&&<Link className={link} href={"/courses/"+item.id+"/learn"}>{item.completed?"Review course":"Continue learning"}</Link>}
  </li>;
}

function HistorySection({title,icon,items,kind,loading,error,retry,disabled,hasMore,href,action}) {
  const [expanded,setExpanded]=useState(false);
  const list=items??[];
  const count=list.filter(item=>item.completed).length;
  return <section className="min-w-0 rounded-xl border border-[#e5e9f0] p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="flex items-center gap-2 font-bold"><Icon name={icon} className="h-5 w-5 shrink-0 text-[#26469b]"/>{title}</h3>
      {!disabled&&<Link href={href} className={link}>{action}</Link>}
    </div>
    {disabled?<p className={"mt-3 "+muted}>Courses are currently unavailable.</p>:<>
      {loading&&<p className={"mt-3 "+muted} role="status">Loading history…</p>}
      {error&&<div className="mt-3 space-y-2"><p role="alert" className="text-sm text-red-700">Unable to load history. Please try again.</p>{retry&&<button type="button" onClick={retry} className={button}>Retry</button>}</div>}
      {!loading&&!error&&!list.length&&<p className={"mt-3 "+muted}>{hasMore?"No records in the loaded course pages yet.":"No learning records yet."}</p>}
      {list.length>0&&<>
        <p className={"mt-3 mb-2 "+muted}>{list.length} {hasMore?"loaded ":""}{list.length===1?"record":"records"} · {count} {kind==="group"?"attended":kind==="course"?"certificates earned":"completed"}</p>
        <ul>{(expanded?list:list.slice(0,5)).map(item=><HistoryRow key={item.id} item={item} kind={kind}/>)}</ul>
        {list.length>5&&<button type="button" className={button} onClick={()=>setExpanded(v=>!v)}>{expanded?"Show fewer":"Show all "+list.length+" records"}</button>}
      </>}
    </>}
  </section>;
}

export default function StudentLearningHistory() {
  const tutoring=useSessionHistory("tutoring"),group=useSessionHistory("group"),courses=useCourseHistory();
  const courseItems=courses.items.filter(item=>item.format!=="live");
  const bootcamps=courses.items.filter(item=>item.format==="live");
  const courseProps={kind:"course",loading:courses.loading,error:!courses.loading&&courses.error,disabled:courses.disabled,hasMore:courses.hasMore,href:"/courses/learning",action:"My learning"};
  return <div className="space-y-4">
    <div>
      <h2 className="text-xl font-extrabold">Learning history</h2>
      <p className={"mt-2 "+muted}>Track your sessions, enrolments and progress. Only you can see this history.</p>
    </div>
    <HistorySection title="One-on-one tutoring" icon="user" kind="tutoring" {...tutoring} loading={!tutoring.items&&!tutoring.error} href="/dashboard/student" action="My sessions"/>
    <HistorySection title="Group classes" icon="calendar" kind="group" {...group} loading={!group.items&&!group.error} href="/dashboard/student/group-classes" action="My group classes"/>
    <HistorySection title="Courses" icon="courses" {...courseProps} items={courseItems}/>
    <HistorySection title="Bootcamps" icon="book" {...courseProps} items={bootcamps}/>
    {!courses.disabled&&<div className="flex flex-wrap items-center gap-3">
      {courses.error&&!courses.loading?<button type="button" onClick={courses.retry} className={button}>Retry course history</button>:
        courses.hasMore&&<button type="button" onClick={courses.more} disabled={courses.loading} className={button}>Load more courses and bootcamps</button>}
      <button type="button" className={button} onClick={courses.refresh} disabled={courses.loading}>Refresh courses</button>
      <Link href="/courses/learning#certificates" className={link}>My certificates</Link>
    </div>}
    {!courses.disabled&&<p className="text-xs text-[#68758c]">Courses and bootcamps show currently available enrolments. Earned certificates can be viewed in My certificates.</p>}
  </div>;
}
