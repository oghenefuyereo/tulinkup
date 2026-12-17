"use strict";
function createCourseMediaWorker({service,intervalMs=15000}){
  let stopped=true,timer,active;
  async function cycle(){
    for(let i=0;i<4&&!stopped;i++){
      const {job}=await service.claim();
      if(!job)break;
      let result;
      try{result=await service.process(job);}catch{result={outcome:"retry"};}
      await service.finish(job,result.outcome,result);
    }
  }
  function tick(){
    if(stopped)return;
    active=cycle().catch(()=>console.warn("Course media reconciliation will retry.")).finally(()=>{
      active=null;if(!stopped)timer=setTimeout(tick,intervalMs);
    });
  }
  return {
    start(){if(!stopped)return;stopped=false;tick();},
    async stop(){stopped=true;clearTimeout(timer);await active;}
  };
}
module.exports={createCourseMediaWorker};
