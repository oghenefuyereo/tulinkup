export const sections=[
 ["overview","Overview","dashboard"],
 ["company","Company profile","home"],
 ["post","Post a job","briefcase"],
 ["jobs","My jobs","book"],
 ["applicants","Applicants","user"],
 ["pipeline","Talent pipeline","chart"],
 ["interviews","Interviews","calendar"],
 ["messages","Messages","message"],
 ["partnerships","School partnerships","courses"],
 ["analytics","Analytics","chart"],
 ["notifications","Notifications","bell"],
 ["team","Team members","user"],
 ["security","Account security","check"],
 ["settings","Settings","menu"]
];
export const homes=["overview","jobs","applicants","messages","interviews"];
export const labels=Object.fromEntries(sections.map(([key,title])=>[key,title]));
export const canOpen=(state,key)=>Object.hasOwn(labels,key)&&(
 state==="approved"||(["new","pending","declined"].includes(state)&&["overview","company","post","jobs","security","settings","messages"].includes(key))
);
export function startSection(account,hash){
 const name=hash.slice(1);
 const target=name||(homes.includes(account.home)?account.home:"overview");
 return canOpen(account.state,target)?target:"overview";
}
export const activityLabels={
 company_application:"New application",shortlisted:"Candidate shortlisted",hired:"Candidate hired",
 interview:"Interview scheduled",declined:"Application declined",call_team_accept:"Interview confirmed",
 call_team_decline:"Interview declined",call_team_cancel:"Interview cancelled",chat_team_note:"New message",
 published:"Job published",closed:"Job closed",web_on:"Sharing enabled",web_off:"Sharing disabled"
};
export const filters={
 applicants:["all","submitted","shortlisted","interview","hired","declined"],
 pipeline:["submitted","shortlisted","interview","hired","declined"],
 messages:["all","unread"],interviews:["upcoming","all"]
};
