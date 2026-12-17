"use client";
import CourseWork from "./CourseWork";
import {useRef,useState} from "react";
import {courseRequest} from "@/lib/coursesClient";

const labels={quiz:"Quiz",assignment:"Assignment",project:"Project",final_project:"Final project"};
const field="w-full min-w-0 rounded-xl border border-[#cbd5e1] bg-white px-3 py-2.5 text-sm font-normal text-[#17233d]";
const secondary="rounded-lg border border-[#dbe2ee] bg-white px-3 py-2 text-sm font-semibold text-[#26469b] disabled:opacity-50";
const caption="text-sm leading-6 text-[#576782]";
const heading="break-words text-lg font-bold text-[#173472]";
const box="space-y-4 rounded-xl border border-[#dbe2ee] p-4";
const question=()=>({prompt:"",options:["",""],correct:0});
function Field({label,children}){
  return <label className="grid min-w-0 gap-1 text-sm font-semibold text-[#263853]">{label}{children}</label>;
}
function Questions({items,change}){
  function update(index,patch){change(items.map((q,i)=>i===index?{...q,...patch}:q));}
  return <div className="space-y-3">
    {items.map((q,i)=><fieldset className="min-w-0 space-y-3 rounded-xl bg-[#f2f5fc] p-3" key={i}>
      <legend className="font-bold text-[#173472]">Question {i+1}</legend>
      <Field label="Question text"><textarea rows={2} required maxLength={300} className={field} value={q.prompt} onChange={e=>update(i,{prompt:e.target.value})}/></Field>
      {q.options.map((option,j)=><div className="flex min-w-0 items-end gap-2" key={j}>
        <div className="min-w-0 flex-1"><Field label={"Option "+(j+1)}><input className={field} required maxLength={120} value={option} onChange={e=>update(i,{options:q.options.map((v,k)=>k===j?e.target.value:v)})}/></Field></div>
        {q.options.length>2&&<button type="button" className={secondary} aria-label={"Remove option "+(j+1)} onClick={()=>update(i,{options:q.options.filter((_,k)=>k!==j),correct:q.correct===j?-1:q.correct>j?q.correct-1:q.correct})}>Remove</button>}
      </div>)}
      {q.options.length<4&&<button type="button" className={secondary} onClick={()=>update(i,{options:[...q.options,""]})}>Add option</button>}
      <Field label="Correct answer"><select className={field} required value={q.correct<0?"":q.correct} onChange={e=>update(i,{correct:e.target.value===""?-1:Number(e.target.value)})}>
        <option value="">Choose an option</option>
        {q.options.map((v,j)=><option key={j} value={j}>Option {j+1} — {v}</option>)}
      </select></Field>
      {items.length>1&&<button type="button" className={secondary} onClick={()=>change(items.filter((_,k)=>k!==i))}>Remove question</button>}
    </fieldset>)}
    {items.length<10&&<button type="button" className={secondary} onClick={()=>change([...items,question()])}>Add question</button>}
  </div>;
}
function Editor({editing,save,close,disabled}){
  const {kind,original}=editing;
  const quiz=kind==="quiz";
  const [title,setTitle]=useState(original?.title??"");
  const [instructions,setInstructions]=useState(original?.instructions??"");
  const [criteria,setCriteria]=useState(original?.criteria??"");
  const [points,setPoints]=useState(original?.points??100);
  const [pass,setPass]=useState(original?.passPercent??70);
  const [questions,setQuestions]=useState(original?.questions??[question()]);
  const [fault,setFault]=useState("");
  async function submit(event){
    event.preventDefault();
    if(!title.trim()||(!quiz&&!instructions.trim()))return setFault("Enter a title and the required instructions.");
    if(quiz){
      for(const [i,q] of questions.entries()){
        const options=q.options.map(v=>v.trim().toLowerCase());
        if(!q.prompt.trim()||options.includes("")||new Set(options).size!==options.length||q.correct<0){
          setFault("Check question "+(i+1)+". Use distinct options and choose the correct answer.");return;
        }
      }
    }
    setFault("");
    await save(editing,{title,instructions,...(quiz?{questions,passPercent:Number(pass)}:{criteria,points:Number(points)})});
  }
  return <form onSubmit={submit} className={box}>
    <h4 className={heading}>{original?"Edit":"Add"} {labels[kind].toLowerCase()}</h4>
    <fieldset className="min-w-0 space-y-3" disabled={disabled}>
      <Field label="Title"><input required className={field} maxLength={150} value={title} onChange={e=>setTitle(e.target.value)}/></Field>
      <Field label={quiz?"Instructions (optional)":"Instructions and deliverables"}><textarea required={!quiz} className={field} maxLength={4000} rows={4} value={instructions} onChange={e=>setInstructions(e.target.value)}/></Field>
      {quiz?<>
        <Field label="Passing score (%)"><input required type="number" min={0} max={100} value={pass} className={field} onChange={e=>setPass(e.target.value)}/></Field>
        <p className={caption}>One point per question. Learners can retry and see their best score.</p>
        <Questions items={questions} change={setQuestions}/>
        {original&&<p className={caption}>Saving creates a new quiz version. Previous attempts stay with the old version.</p>}
      </>:<>
        <Field label="Assessment criteria (optional)"><textarea className={field} maxLength={2000} rows={3} value={criteria} onChange={e=>setCriteria(e.target.value)}/></Field>
        <Field label="Available points"><input type="number" required min={1} max={1000} className={field} value={points} onChange={e=>setPoints(e.target.value)}/></Field>
      </>}
      {fault&&<p role="alert" className="text-sm text-red-800">{fault}</p>}
      <div className="flex flex-wrap gap-2"><button className="btn-primary">Save {labels[kind].toLowerCase()}</button>
        <button className={secondary} type="button" onClick={close}>Cancel</button></div>
    </fieldset>
  </form>;
}
export function ActivityBuilder({lesson,revision,path,run,disabled,editing,setEditing}){
  const items=lesson.activities??[];
  const [error,setError]=useState("");
  async function save({kind,original,version},data){
    setError("");
    const ok=await run(async signal=>{
      try{
        await courseRequest(path+"/activity",{method:"POST",signal:AbortSignal.any([signal,AbortSignal.timeout(25000)]),
          body:{revision:version,kind,previous:original?.activityId??null,data}});
      }catch(err){setError(err.message);throw err;}
    },data?"Activity saved.":"Activity removed.");
    if(ok)setEditing(null);
  }
  return <section className="space-y-3 border-t border-[#dbe2ee] pt-4">
    <h3 className={heading}>Lesson activities</h3>
    {error&&<p role="alert" className="text-sm text-red-800">{error}</p>}
    {editing?<Editor editing={editing} save={save} close={()=>{setEditing(null);setError("");}} disabled={disabled}/>:<>
      {items.map(a=><div className={box} key={a.activityId}>
        <div><p className={caption}>{labels[a.kind]} · {a.points} {a.points===1?"point":"points"}</p><h4 className="break-words font-semibold">{a.title}</h4></div>
        <div className="flex flex-wrap gap-2">
          <button type="button" disabled={disabled} className={secondary} onClick={()=>{setError("");setEditing({kind:a.kind,original:a,version:revision});}}>Edit</button>
          <button type="button" disabled={disabled} className={secondary} onClick={()=>{if(window.confirm("Remove this activity from the lesson?"))void save({kind:a.kind,original:a,version:revision},null);}}>Remove</button>
        </div>
      </div>)}
      <div className="flex flex-wrap gap-2">{Object.entries(labels).filter(([kind])=>!items.some(a=>a.kind===kind)).map(([kind,label])=>
        <button className={secondary} type="button" key={kind} disabled={disabled} onClick={()=>{setError("");setEditing({kind,version:revision});}}>Add {label.toLowerCase()}</button>)}</div>
    </>}
  </section>;
}
function Quiz({activity:a,preview,path}){
  const [answers,setAnswers]=useState(()=>a.questions.map(()=>null));
  const [result,setResult]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState("");
  const pending=useRef(null),locked=useRef(false);
  const summary=result?.summary??a.summary;
  async function submit(e){
    e.preventDefault();
    if(preview||locked.current||answers.includes(null))return;
    locked.current=true;setBusy(true);setError("");
    try{
      pending.current??=crypto.randomUUID();
      const response=await courseRequest(path+"/submit-quiz",{method:"POST",body:{activityId:a.activityId,attemptId:pending.current,answers}});
      setResult(response);pending.current=null;
    }catch(err){setError(err.message);}finally{locked.current=false;setBusy(false);}
  }
  return <form className="space-y-4" onSubmit={submit}>
    <p className={caption}>Pass mark {a.passPercent}%{summary?.attempts>0?" · Best "+summary.best+"/"+a.points+" · Latest "+summary.latest+"/"+a.points+" · Attempts "+summary.attempts:""}</p>
    {result?<div className="space-y-3">
      <p role="status" className="rounded-xl bg-[#edf1fa] p-3 font-bold text-[#173472]">{result.score} / {result.points} · {result.passed?"Passed":"Below the pass mark"}</p>
      <button type="button" className={secondary} onClick={()=>{setAnswers(a.questions.map(()=>null));setResult(null);}}>Try again</button>
    </div>:<>
      {a.questions.map((q,i)=><fieldset className="min-w-0 space-y-2" disabled={busy||preview} key={i}>
        <legend className="mb-2 break-words font-semibold">{i+1}. {q.prompt}</legend>
        {q.options.map((v,j)=><label key={j} className={"flex items-baseline gap-3 rounded-lg border p-3 "+(answers[i]===j?"border-[#26469b] bg-[#edf1fa]":"border-[#dbe2ee]")}>
          <input type="radio" name={a.activityId+"-"+i} required checked={answers[i]===j} onChange={()=>{pending.current=null;setAnswers(prev=>prev.map((n,k)=>i===k?j:n));}}/>
          <span className="min-w-0 break-words">{v}</span>
        </label>)}
      </fieldset>)}
      {error&&<p role="alert" className="text-sm text-red-800">{error}</p>}
      {preview?<p className={caption}>Tutor preview. Only enrolled learners can submit a quiz.</p>:
        <button disabled={busy||answers.includes(null)} className="btn-primary">{busy?"Checking…":"Submit quiz"}</button>}
    </>}
  </form>;
}
export function LessonActivities({base,items=[],path,preview}){
  return items.map(a=><section key={a.activityId} className={box}>
    <div><p className="text-sm font-semibold text-[#26469b]">{labels[a.kind]} · {a.points} {a.points===1?"point":"points"}</p>
      <h2 className={heading}>{a.title}</h2></div>
    {a.instructions&&<p className="whitespace-pre-wrap break-words leading-7">{a.instructions}</p>}
    {a.kind==="quiz"?<Quiz activity={a} preview={preview} path={path}/>:<>
      {a.criteria&&<div><h3 className="font-bold text-[#173472]">Assessment criteria</h3><p className="whitespace-pre-wrap break-words leading-7">{a.criteria}</p></div>}
      <CourseWork base={base} owner={preview} activity={a}/>
    </>}
  </section>);
}
