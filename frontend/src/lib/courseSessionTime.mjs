export function localInput(date){
  return new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,16);
}
export function sessionTime(value,now=Date.now()){
  const date=new Date(value);
  if(!Number.isFinite(date.getTime())||date.getTime()<=now||date.getTime()>now+365*86400000||localInput(date)!==value)return null;
  return date.toISOString();
}
