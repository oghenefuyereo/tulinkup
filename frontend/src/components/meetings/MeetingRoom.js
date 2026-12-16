"use client";

import {useCallback,useEffect,useState} from "react";
import Link from "next/link";
import {LiveKitRoom,VideoConference} from "@livekit/components-react";
import "@livekit/components-styles";
import {meetingRequest,meetingDate} from "@/lib/meetingsClient";
import {MeetingGate,MeetingHeading,panelClass,muted,ErrorNotice,Notice,Status} from "./MeetingUI";

function Room({id}){
  const path="/"+id+"/room";
  const [room,setRoom]=useState(null),[connection,setConnection]=useState(null),[error,setError]=useState(""),[busy,setBusy]=useState(false);
  const [checked,setChecked]=useState(false);
  const [revision,setRevision]=useState(0);
  // Re-check eligibility and status even while connected; fail closed.
  useEffect(()=>{
    const controller=new AbortController();
    let pending=false;
    async function refresh(){
      if(pending)return;pending=true;
      try{
        const data=await meetingRequest(path,{signal:AbortSignal.any([controller.signal,AbortSignal.timeout(12000)])});
        if(controller.signal.aborted)return;
        setRoom(data.room);setChecked(true);setError("");
        if(!data.room.canJoin)setConnection(null);
      }catch(e){if(!controller.signal.aborted){setRoom(null);setConnection(null);setError(e.message);setChecked(true);}}
      finally{pending=false;}
    }
    void refresh();
    const interval=setInterval(refresh,8000);
    return ()=>{controller.abort();clearInterval(interval);};
  },[path,revision]);
  const disconnect=useCallback(()=>setConnection(null),[]);
  async function action(kind){
    if(busy)return;
    if(kind==="end"&&!window.confirm("End the meeting for everyone?"))return;
    setBusy(true);setError("");
    try {
      const data=await meetingRequest(path+"/"+kind,{method:"POST"});
      setRoom(data.room);
      if(kind==="end"){setConnection(null);setRevision(v=>v+1);return;}
      const url=new URL(data.connection.url);
      if(url.protocol!=="wss:"&&!(url.protocol==="ws:"&&["localhost","127.0.0.1"].includes(url.hostname)))throw new Error("Secure video connection unavailable.");
      if(typeof data.connection.token!=="string"||!data.connection.token)throw new Error("Video connection unavailable.");
      setConnection(data.connection);
      setRevision(v=>v+1);
    }catch(err){setError(err.message);setRevision(v=>v+1);}
    finally{setBusy(false);}
  }
  return <div className="space-y-4">
    <MeetingHeading title="Meeting room" back={null}><Link href={"/meetings/"+id} className="btn-secondary" onClick={disconnect}>Back to meeting</Link></MeetingHeading>
    {!checked&&<Notice>Checking room access…</Notice>}
    <ErrorNotice message={error}/>
    {room&&<section className={panelClass+" space-y-3"}>
      <div className="flex flex-wrap items-center justify-between gap-2"><Status status={room.status}/><p className={muted}>{meetingDate(room.startsAt)}</p></div>
      {!connection&&room.status==="scheduled"&&!room.canStart&&<Notice>{room.isHost?"The room opens shortly before the scheduled time.":"Waiting for the host to start the meeting."}</Notice>}
      {!connection&&room.status==="live"&&!room.canJoin&&<Notice>You do not currently have permission to join.</Notice>}
      <div className="flex flex-wrap gap-2">
        {!connection&&room.canStart&&<button className="btn-primary" disabled={busy} onClick={()=>action("start")}>Start meeting</button>}
        {!connection&&room.canJoin&&<button className="btn-primary" disabled={busy} onClick={()=>action("join")}>Join meeting</button>}
        {connection&&<button className="btn-secondary" disabled={busy} onClick={disconnect}>Leave video</button>}
        {room.canEnd&&<button className="btn-secondary text-red-700" disabled={busy} onClick={()=>action("end")}>End for everyone</button>}
      </div>
    </section>}
    {connection&&room?.canJoin&&<div className="h-[65vh] min-h-[350px] overflow-hidden rounded-2xl bg-[#171b24]">
      <LiveKitRoom token={connection.token} serverUrl={connection.url} connect video={false} audio={false} data-lk-theme="default" style={{height:"100%"}} onDisconnected={disconnect} onError={()=>{disconnect();setError("Video disconnected. Join again when ready.");}}>
        <VideoConference/>
      </LiveKitRoom>
    </div>}
  </div>;
}
export default function MeetingRoom({meetingId}){return <MeetingGate><Room id={meetingId}/></MeetingGate>;}
