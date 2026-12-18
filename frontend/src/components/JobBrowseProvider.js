"use client";
import {createContext,useContext,useReducer,useState} from "react";
import {useAuth} from "@/context/AuthContext";
import {currentView,updateView} from "@/lib/jobBrowse.mjs";

const JobBrowse=createContext(null);

function BrowseSession({children}){
  const [tab,select]=useState("all");
  const [views,dispatch]=useReducer(updateView,{});
  return <JobBrowse.Provider value={{tab,select,views,dispatch}}>{children}</JobBrowse.Provider>;
}

export function JobBrowseProvider({children}){
  const {user}=useAuth();
  return <BrowseSession key={user?.id??user?.userId??"guest"}>{children}</BrowseSession>;
}

export function useJobTab(){
  const {tab,select}=useContext(JobBrowse);
  return {tab,select};
}

export function useJobPage(tab){
  const {views,dispatch}=useContext(JobBrowse);
  return {
    ...currentView(views,tab),
    go:page=>dispatch({tab,page}),
    search:filters=>dispatch({tab,filters})
  };
}
