"use client";

import {useEffect,useState,useSyncExternalStore} from "react";
import Link from "next/link";
import {Icon} from "./Icons";
import EmployerBrandLogo from "./EmployerBrandLogo";
import {SupportThread,useEmployerSupportSummary,officialTitle} from "./EmployerSupportInbox";
import {savedCompanyLogo} from "@/lib/employerBrand.mjs";
import {api,usePanel,Action,Pager,Field,EmployerWorkspace,CompanyForm,BrandManager,Postings,
 Network,Analytics,Candidate,EmployerSecurity} from "./Recruitment";
import {sections,labels,homes,canOpen,startSection,activityLabels,filters} from "@/lib/employerDashboard.mjs";

const stack="min-w-0 space-y-4",row="flex flex-wrap items-center gap-3";
const card="panel min-w-0 space-y-4 break-words p-5";
const heading="text-lg font-bold text-[#173472]";
const small="text-sm text-slate-600";
const when=value=>new Date(value).toLocaleString(undefined,{dateStyle:"medium",timeStyle:"short"});
const status={new:"Email verified",pending:"Under review",declined:"Changes requested",approved:"Verified employer"};
const subscribe=fn=>{window.addEventListener("hashchange",fn);return ()=>window.removeEventListener("hashchange",fn);};
const getHash=()=>window.location.hash;
const emptyHash=()=>"";

function Applicant({id,back,teamId,showThread}){
 const {data,feedback,busy,run}=usePanel("employer",{op:"reviewApplicant",id,...(teamId?{teamId}:{})});
 return <fieldset className={stack} disabled={busy}>
  <div className={row}><Action onClick={back}>← Back to list</Action><strong>{data?.title}</strong></div>
  {feedback}
  {data&&<Candidate key={data.id+data.revision} x={data} mode="employer" job={data.job} run={run} teamId={teamId} showThread={showThread}/>}
 </fieldset>;
}

function CandidateList({section,teamId}){
 const options=filters[section];
 const [filter,select]=useState(options[0]),[page,go]=useState(0),[id,open]=useState("");
 const {data,feedback,refresh}=usePanel("employer",{op:"desk",section,filter,page,...(teamId?{teamId}:{})});
 if(id)return <Applicant id={id} teamId={teamId} showThread={section==="messages"||section==="interviews"} back={()=>{open("");refresh();}}/>;
 return <div className={stack}>
  <div className="flex flex-wrap items-center justify-between gap-3">
   <div className="flex flex-wrap gap-2" role="group" aria-label="Filter list">
    {options.map(k=><button key={k} type="button" aria-pressed={filter===k}
     className={"rounded-full border px-4 py-2 text-sm font-semibold capitalize "+(filter===k?"border-[#26469b] bg-[#26469b] text-white":"border-slate-200 bg-white text-slate-700")}
     onClick={()=>{select(k);go(0);}}>{k}</button>)}
   </div>{feedback}
  </div>
  {section==="interviews"&&<p className={small}>Times are local. Open an applicant’s conversation to schedule or start a video interview. Meetings created with a separate link are managed in Meetings.</p>}
  {data&&!data.items.length&&<div className={card}><h2 className={heading}>No matching {section==="pipeline"?"applicants":labels[section].toLowerCase()}</h2>
   {section==="interviews"&&<a href="#applicants" className="font-bold text-[#26469b]">Choose an applicant to invite →</a>}</div>}
  {data?.items.map(x=><article key={x.id} className="panel flex flex-wrap items-center justify-between gap-4 p-5">
   <div className="min-w-0 space-y-1 break-words"><h2 className={heading}>{x.name}</h2>
    <p>{x.title} · <span className="capitalize">{x.stage}</span></p>
    {x.starts&&<p className="font-semibold text-[#26469b]">{when(x.starts)} · {x.call_status}</p>}
    <p className={small}>Updated {when(section==="messages"?x.last_message:x.changed)}{!teamId&&x.unread>0?" · "+x.unread+" unread":""}</p>
   </div>
   <Action onClick={()=>open(x.id)}>{section==="messages"?"Open conversation":section==="interviews"?"View interview":"Review application"}</Action>
  </article>)}
  <Pager page={page} more={data?.more} go={go}/>
 </div>;
}

function Activity({items,open}){
 return <ul className="divide-y divide-slate-100">
  {!items.length&&<li className="py-4 text-slate-600">Activity will appear here as you recruit.</li>}
  {items.map((x,i)=><li key={i} className="flex flex-wrap items-center justify-between gap-3 py-4">
   <div className="min-w-0 break-words">
    <p className="font-bold">{activityLabels[x.kind]||"Recruitment update"}</p>
    <p className={small}>{x.title} · {when(x.occurred)}</p>
   </div>
   {x.candidate?<button type="button" className="py-2 font-semibold text-[#26469b]" onClick={()=>open(x)}>View application →</button>:
    <a className="py-2 font-semibold text-[#26469b]" href="#jobs">My jobs →</a>}
  </li>)}
 </ul>;
}

function ActivityView({section,support}){
 const [page,go]=useState(0),[selected,open]=useState(null);
 const {data,feedback,refresh}=usePanel("employer",{op:"desk",section,filter:"all",page});
 if(selected)return <Applicant id={selected.candidate} showThread={!!selected.kind?.includes("team_")} back={()=>{open(null);refresh();}}/>;
 const summary=data?.summary;
 return <div className={stack}>
  {summary&&<>
   <div className="grid grid-cols-2 gap-3 xl:grid-cols-3">
    {[["open","Active jobs","jobs","briefcase"],["applicants","Applications","applicants","user"],["shortlisted","Shortlisted","pipeline","bookmark"],
      ["upcoming","Upcoming interviews","interviews","calendar"],["hired","Hires","analytics","check"],["unread","Unread messages","messages","message"]].map(([k,title,to,icon])=>
     <a key={k} href={"#"+to} className="panel block p-4 transition-colors hover:border-[#26469b]">
      <div className="flex items-center justify-between gap-2"><strong className="text-3xl text-[#173472]">{k==="unread"?Number(summary[k]||0)+Number(support?.unread||0):summary[k]}</strong>
       <Icon name={icon} className="size-6 text-[#26469b]"/></div>
      <span className="mt-2 block text-sm font-semibold text-slate-600">{title}</span>
     </a>)}
   </div>
   <p className={small}>Counts cover retained applications on your available postings. Analytics also counts withdrawals.</p>
   <section className={card}><div className="flex flex-wrap justify-between gap-3"><h2 className={heading}>Next interviews</h2><a href="#interviews" className="font-bold text-[#26469b]">All interviews →</a></div>
    {!data.upcoming.length&&<p className={small}>No upcoming interviews. Choose an applicant to propose a time.</p>}
    {data.upcoming.map(x=><button type="button" onClick={()=>open({candidate:x.id,kind:"call_team_open"})}
      className="block w-full rounded-xl bg-slate-50 p-4 text-left hover:bg-blue-50" key={x.id}>
     <strong>{when(x.starts)} · {x.name}</strong><br/>{x.title} · {x.call_status}
    </button>)}
   </section>
  </>}
  {section==="notifications"&&support?.latest&&<section className={card}><div className="flex flex-wrap justify-between gap-2"><div><h2 className={heading}>{officialTitle(support.latest.kind)}</h2><p className={small}>TuLinkUp Administration · {when(support.latest.createdAt)}{Number(support.unread)>0?" · "+support.unread+" unread":""}</p></div><a href="#messages" className="font-semibold text-[#26469b]">Open official messages →</a></div></section>}
  <section className={card}>
   <div className="flex flex-wrap items-center justify-between gap-3"><h2 className={heading}>Recent activity</h2>{feedback}</div>
   {data&&<Activity items={data.items.slice(0,summary?5:10)} open={open}/>}
   {summary?<a href="#notifications" className="font-semibold text-[#26469b]">All notifications →</a>:<Pager page={page} more={data?.more} go={go}/>}
  </section>
 </div>;
}

function Team({account,changed}){
 const [page,go]=useState(0),[team,choose]=useState(null);
 const {data,feedback,busy,run,refresh}=usePanel("employer",{op:"team",page});
 if(team)return <section className={stack}><Action onClick={()=>{choose(null);refresh();}}>← Team members</Action>
  <h2 className={heading}>{team.company} · Applicant review</h2><CandidateList section="applicants" teamId={team.id}/></section>;
 return <fieldset className={stack} disabled={busy}>
  <form className={card} onSubmit={e=>{
   e.preventDefault();const form=e.currentTarget,email=new FormData(form).get("email");
   run({op:"inviteRecruiter",email},r=>r.sent?"Invitation emailed.":"Invitation saved. We could not confirm email delivery. The recipient can also check Team members.",
     ()=>{form.reset();go(0);});
  }}>
   <h2 className={heading}>Invite a recruiter</h2>
   <p>Invite someone at @{account.email.split("@")[1]}. They need an approved employer account to accept within seven days.</p>
   <p className={small}>Recruiters can review all your available applications, download résumés, view shared samples and shortlist candidates. You retain control of messages, interviews and final decisions.</p>
   <Field label="Recruiter work email" name="email" type="email" maxLength={254}/>
   <button className="btn-primary">Send invitation</button>
  </form>
  {feedback}
  {data&&!data.items.length&&<p className={card}>No invitations or team members yet.</p>}
  {data?.items.map(x=><article className={card} key={x.id}>
   <h2 className={heading}>{x.outgoing?x.address:x.company}</h2>
   <p>{x.accepted?"Active recruiter":x.expired?"Expired invitation":"Invitation pending"} · {when(x.accepted||x.invited)}</p>
   <div className={row}>
    {!x.outgoing&&(x.accepted?<Action onClick={()=>choose(x)}>Review applications</Action>:
     <Action onClick={()=>run({op:"acceptTeam",id:x.id},"Invitation accepted.",changed)}>Accept invitation</Action>)}
    <Action onClick={()=>window.confirm("End this team membership or invitation?")&&run({op:"removeTeam",id:x.id},"Access removed.",changed)}>
     {x.outgoing?(x.accepted?"Revoke access":"Remove invitation"):(x.accepted?"Leave team":"Decline invitation")}
    </Action>
   </div>
  </article>)}
  <Pager page={page} more={data?.more} go={go}/>
 </fieldset>;
}

function MyJobs({account,brandPanel}){
 const [tab,show]=useState("posted");
 const {data,feedback}=brandPanel;
 return <div className={stack}>
  <div className={row}>
   <Action className={tab==="posted"?"btn-primary":"btn-secondary"} aria-pressed={tab==="posted"} onClick={()=>show("posted")}>Published &amp; closed</Action>
   <Action className={tab==="drafts"?"btn-primary":"btn-secondary"} aria-pressed={tab==="drafts"} onClick={()=>show("drafts")}>Drafts</Action>
  </div>
  {tab==="drafts"?<EmployerWorkspace data={account}/>:data?<Postings mode="employer" publicCompany={data.visible}/>:feedback}
 </div>;
}

function EmployerMessages({approved,support}){
 const [tab,setTab]=useState("support");
 return <div className={stack}>
  <div className={row} role="group" aria-label="Message inbox">
   <button type="button" className={tab==="support"?"btn-primary":"btn-secondary"} aria-pressed={tab==="support"} onClick={()=>setTab("support")}>TuLinkUp Support{Number(support.data?.unread)>0?" ("+support.data.unread+")":""}</button>
   {approved&&<button type="button" className={tab==="applicants"?"btn-primary":"btn-secondary"} aria-pressed={tab==="applicants"} onClick={()=>setTab("applicants")}>Applicant messages</button>}
  </div>
  {tab==="support"||!approved?<SupportThread request={api} onChanged={support.refresh}/>:<CandidateList section="messages"/>}
 </div>;
}

function Content({section,account,run,refresh,brandPanel,support}){
 const approved=account.state==="approved";
 if(section==="messages")return <EmployerMessages approved={approved} support={support}/>;
 if(section==="settings")return <form className={card} onSubmit={e=>{
  e.preventDefault();run({op:"preferences",home:new FormData(e.currentTarget).get("home")},"Settings saved.");
 }}>
  <h2 className={heading}>Dashboard preferences</h2>
  <label className="block font-semibold">Start page after sign-in
   <select className="mt-2 block w-full rounded-xl border border-slate-200 bg-white p-3" name="home" defaultValue={canOpen(account.state,account.home)?account.home:"overview"}>
    {homes.filter(k=>canOpen(account.state,k)).map(k=><option key={k} value={k}>{labels[k]}</option>)}
   </select>
  </label><button className="btn-primary">Save preferences</button>
 </form>;
 if(section==="security")return <>
  <div className={card}><h2 className={heading}>{account.hasPassword?"Change password":"Set a password"}</h2>
   <p>Confirm your work email with a fresh link, then choose Set or reset your password.</p>
   <Action onClick={()=>run({op:"request",email:account.email},"Check your work inbox for a private link.")}>Send password setup link</Action>
  </div>
  <EmployerSecurity key={account.email} hasPassword={account.hasPassword} accountRun={run}/>
 </>;
 if(section==="company")return approved?<BrandManager panel={brandPanel}/>:<CompanyForm data={account} run={run}/>;
 if(section==="post")return <EmployerWorkspace data={account} create/>;
 if(section==="jobs")return approved?<MyJobs account={account} brandPanel={brandPanel}/>:<EmployerWorkspace data={account}/>;
 if(!approved)return <>
  <section className={card}><h2 className={heading}>{account.state==="pending"?"Company review in progress":"Prepare your first job"}</h2>
   <p>Your email is verified. Save job drafts while your company is under review. Publishing and applicant access become available after approval.</p>
   <div className={row}><a className="btn-primary" href="#company">{account.state==="pending"?"Review company details":"Complete company profile"}</a>
   <a href="#jobs" className="btn-secondary">My drafts</a></div>
  </section>
  <EmployerWorkspace data={account}/>
 </>;
 if(section==="team")return <Team account={account} changed={refresh}/>;
 if(section==="analytics")return <Analytics mode="employer"/>;
 if(section==="partnerships")return <Network mode="employer"/>;
 if(Object.hasOwn(filters,section))return <CandidateList section={section}/>;
 return <ActivityView section={section} support={support.data}/>;
}

function Portal({account,run,busy,feedback,refresh,message}){
 const hash=useSyncExternalStore(subscribe,getHash,emptyHash);
 const section=startSection(account,hash);
 const support=useEmployerSupportSummary(api);
 const brandPanel=usePanel("employer",{op:"brand"},account.state==="approved");
 const logo=savedCompanyLogo(brandPanel.lastData?.logo);
 function refreshAll(){refresh();support.refresh();if(account.state==="approved")brandPanel.refresh();}
 useEffect(()=>{window.scrollTo(0,0);},[section]);
 const company=account.profile?.name||account.email.split("@")[1];
 const available=sections.filter(([k])=>canOpen(account.state,k));
 if(!Object.hasOwn(status,account.state))return <p>Employer access is unavailable.</p>;
 return <main className="min-h-screen bg-[#f6f8fc]">
  <div className="mx-auto grid max-w-[1400px] gap-5 px-3 py-5 sm:px-6 lg:grid-cols-[260px_minmax(0,1fr)] lg:gap-7 lg:py-8">
   <aside className="min-w-0">
    <div className="panel space-y-3 p-4 lg:sticky lg:top-24 lg:max-h-[calc(100dvh-7rem)] lg:overflow-y-auto">
     <div className="flex items-start gap-3 border-b border-slate-100 pb-4">
      <EmployerBrandLogo name={company} src={logo}/>
      <div className="min-w-0 break-words"><p className="text-xs font-semibold uppercase tracking-wider text-slate-500">Employer account</p>
       <p className="font-bold text-[#173472]">{company}</p><p className={small}>{status[account.state]}</p></div>
     </div>
     <label className="block font-semibold lg:hidden">Dashboard menu
      <select className="mt-2 w-full rounded-xl border border-slate-200 bg-white p-3" value={section} onChange={e=>{window.location.hash=e.target.value;}}>
       {available.map(([k,title])=><option key={k} value={k}>{title}{k==="messages"&&Number(support.data?.unread)>0?" ("+support.data.unread+")":""}</option>)}
      </select>
     </label>
     <nav className="hidden space-y-1 lg:block" aria-label="Employer dashboard">
      {available.map(([k,title,icon])=><a key={k} href={"#"+k} aria-current={section===k?"page":undefined}
        className={"flex min-h-10 items-center gap-3 rounded-xl px-3 py-2 text-sm font-semibold "+(section===k?"bg-[#edf1fc] text-[#26469b]":"text-slate-700 hover:bg-slate-50")}>
       <Icon name={icon} className="size-5"/>{title}{k==="messages"&&Number(support.data?.unread)>0&&<span className="ml-auto rounded-full bg-[#26469b] px-2 py-0.5 text-xs text-white">{support.data.unread}</span>}
      </a>)}
     </nav>
     <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
      <span className="break-all text-xs text-slate-600">{account.email}</span>
      <button className="font-semibold text-[#26469b]" disabled={busy} onClick={()=>run({op:"logout"},"Signed out.")}>Sign out</button>
     </div>
    </div>
   </aside>
   <section className={stack}>
    <header className="flex flex-wrap items-center justify-between gap-3">
     <div><p className="text-xs font-bold uppercase tracking-widest text-[#26469b]">TuLinkUp Careers</p>
      <h1 className="mt-1 text-3xl font-bold tracking-tight text-[#173472]">{labels[section]}</h1></div>
     <div className={row}><Action disabled={busy} onClick={refreshAll}>Refresh account</Action>
      {section!=="post"&&<a className="btn-primary" href="#post">+ Post a job</a>}</div>
    </header>
    {(busy||message)&&feedback}
    {account.state==="declined"&&["company","overview"].includes(section)&&<div className="rounded-xl border border-amber-200 bg-amber-50 p-4">Changes requested. <a href="#messages" className="font-semibold underline">Read your review message</a> before resubmitting.</div>}
    {account.invitations>0&&account.state==="approved"&&section!=="team"&&<a href="#team" className="block rounded-xl border border-amber-200 bg-amber-50 p-4 font-semibold text-[#173472]">Recruiter invitations waiting · {account.invitations} →</a>}
    <fieldset disabled={busy} className={stack}><Content key={section} section={section} account={account} run={run} refresh={refreshAll} brandPanel={brandPanel} support={support}/></fieldset>
   </section>
  </div>
 </main>;
}

export default function EmployerDashboard(){
 const panel=usePanel("employer",{op:"account"});
 const denied=[401,403].includes(panel.error?.status);
 useEffect(()=>{
  if(denied)window.location.replace("/employers");
 },[denied]);
 if(!panel.data)return <main className="mx-auto max-w-3xl p-6">
  {denied?<Link href="/employers">Sign in to your employer account</Link>:panel.feedback}
 </main>;
 return <Portal key={panel.data.email} {...panel} account={panel.data}/>;
}
