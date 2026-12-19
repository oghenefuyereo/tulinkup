"use client";
import {useEffect,useState} from "react";
import Link from "next/link";
import {sharingRequest} from "@/lib/contentSharing.mjs";
import {useAuth} from "@/context/AuthContext";
import ContentShare from "../ContentShare";
import CommunityVideoPlayer from "./CommunityVideoPlayer";
import CommunityPostInteractions from "./CommunityPostInteractions";
export default function SharedPost({id}){
 const {user,loading}=useAuth();
 const [state,setState]=useState(null);
 const viewer=String(user?.userId??user?.id??"");
 useEffect(()=>{
  if(!user)return;
  const controller=new AbortController();
  sharingRequest({action:"target",kind:"post",id},controller.signal).then(data=>setState({id,viewer,data})).catch(e=>{if(!controller.signal.aborted)setState({id,viewer,error:e.message});});
  return()=>controller.abort();
 },[id,user,viewer]);
 if(loading)return <p>Loading…</p>;
 if(!user)return <Link className="btn-primary" href={"/login?post="+encodeURIComponent(id)}>Sign in to view this community post</Link>;
 const current=state?.id===id&&state?.viewer===viewer?state:null;
 if(!current)return <p>Loading post…</p>;
 if(current.error)return <p role="alert">{current.error}</p>;
 const t=current.data.target;
 return <article className="panel space-y-4 p-5">
  <Link href="/" className="text-sm font-bold text-[#26469b]">← Learning Feed</Link>
  <p className="font-semibold">{t.author}</p><h1 className="text-xl font-bold break-words">{t.title}</h1>
  <p className="whitespace-pre-wrap break-words">{t.content}</p>
  {t.video&&<CommunityVideoPlayer postId={id} video={t.video}/>}
  {t.resourceUrl?.startsWith("https://")&&<a className="btn-secondary" href={t.resourceUrl} target="_blank" rel="noopener noreferrer">Open learning resource</a>}
  <ContentShare kind="post" id={id}/>
  {process.env.NEXT_PUBLIC_COMMUNITY_INTERACTIONS_ENABLED==="true"&&<CommunityPostInteractions postId={id}/>}
 </article>;
}
