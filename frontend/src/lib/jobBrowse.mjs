export const initialSearch={query:"",location:"",type:"",arrangement:"",days:"",sort:"newest"};
const emptyView={filters:initialSearch,page:0};

// Only store the submitted search and page. Always request fresh, authorised results.
export function currentView(views,tab){
  return views[tab]??emptyView;
}

export function updateView(views,{tab,filters,page}){
  const view=filters ? {filters,page:0} : {...currentView(views,tab),page};
  return {...views,[tab]:view};
}

export function previewFields({info,deadline}){
  const close=new Date(deadline);
  return {
    title:info.title,
    summary:[info.type,info.arrangement,info.location].filter(Boolean).join(" · "),
    pay:info.pay,
    closes:deadline&&Number.isFinite(close.getTime())?close.toUTCString():null
  };
}
