"use client";
import {useSyncExternalStore} from "react";
import DemoCalendar from "@/components/DemoCalendar";
import PartnershipForm from "../partner/PartnershipForm";

function subscribe(fn){
  window.addEventListener("hashchange",fn);
  return ()=>window.removeEventListener("hashchange",fn);
}
function getAccess(){return new URLSearchParams(window.location.hash.slice(1)).get("access")||"";}
export default function DemoPage(){
  const access=useSyncExternalStore(subscribe,getAccess,()=>null);
  if(access===null)return <p className="p-6">Opening demo schedule…</p>;
  return access?<div className="mx-auto max-w-5xl px-4 py-8"><DemoCalendar access={access} key={access}/></div>:<PartnershipForm demoOnly/>;
}
