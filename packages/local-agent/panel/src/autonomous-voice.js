/** Explicit read-only commands. No execution, memory mutation, or external fallback. */
export function classifyAutonomousCommand(text){
 const s=String(text??'').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^\p{L}\p{N} ]/gu,' ').replace(/\s+/g,' ').trim().replace(/^jarvis\s+/,'');
 if(/^(briefing|resumo|status|situacao|como estamos)$/.test(s))return 'BRIEF';
 if(/^(missoes|minhas missoes|mostrar missoes|listar missoes|quantas missoes)$/.test(s))return 'MISSIONS';
 if(/^(oportunidades|mostrar oportunidades|listar oportunidades)$/.test(s))return 'OPPORTUNITIES';
 if(/^(falhas|mostrar falhas|listar falhas)$/.test(s))return 'FAILURES';
 if(/^(consumo|custos|mostrar consumo|mostrar custos)$/.test(s))return 'USAGE';
 return null;
}
export function autonomousCommandReply(text,summary){
 switch(classifyAutonomousCommand(text)){
 case 'BRIEF':return summary.brief;
 case 'MISSIONS':return summary.missions;
 case 'OPPORTUNITIES':return summary.opportunities;
 case 'FAILURES':return summary.failures;
 case 'USAGE':return summary.usage;
 default:return 'Comando não reconhecido. Use resumo, missões, oportunidades, falhas ou consumo. Nenhuma ação foi executada.';
 }
}
/** Never start the legacy/network recognition path. Do not install language packs. */
export async function localRecognitionProbe(Recognition){
 if(typeof Recognition!=='function'||typeof Recognition.available!=='function'||!('processLocally' in Recognition.prototype))return 'UNSUPPORTED';
 let timer;
 try{
  const result=await Promise.race([Recognition.available({langs:['pt-BR'],processLocally:true}),new Promise(resolve=>{timer=setTimeout(()=>resolve('timeout'),5000);})]);
  return result==='available'?'READY':result==='timeout'?'PROBE_TIMEOUT':result==='downloadable'||result==='downloading'?'LANGUAGE_UNAVAILABLE':'UNAVAILABLE';
 }catch{return 'PROBE_FAILED';}finally{clearTimeout(timer);}
}
export async function localRecognitionAvailable(Recognition){return await localRecognitionProbe(Recognition)==='READY';}
export async function listenLocalCommand(Recognition,onReady=()=>true,onStatus=()=>{}){
 const capability=await localRecognitionProbe(Recognition);
 if(!onReady()){onStatus('CANCELLED');return null;}
 if(capability!=='READY'){onStatus(capability);return null;}
 return await new Promise(resolve=>{
  let settled=false,rec;
  const finish=(value,status)=>{if(settled)return;settled=true;clearTimeout(timer);clearInterval(watch);try{rec?.abort();}catch{}onStatus(status);resolve(value);};
  const timer=setTimeout(()=>finish(null,'CAPTURE_TIMEOUT'),12000);
  const watch=setInterval(()=>{if(!onReady())finish(null,'CANCELLED');},150);
  try{
   rec=new Recognition();rec.processLocally=true;
   if(rec.processLocally!==true){finish(null,'UNSUPPORTED');return;}
   rec.lang='pt-BR';rec.continuous=false;rec.interimResults=false;rec.maxAlternatives=1;
   rec.onresult=e=>{if(!onReady()){finish(null,'CANCELLED');return;}const value=String(e.results?.[0]?.[0]?.transcript??'').slice(0,160);finish(value||null,value?'RESULT':'NO_SPEECH');};
   rec.onerror=e=>finish(null,e?.error==='not-allowed'||e?.error==='service-not-allowed'?'PERMISSION_DENIED':e?.error==='audio-capture'?'MICROPHONE_UNAVAILABLE':e?.error==='no-speech'?'NO_SPEECH':'CAPTURE_FAILED');
   rec.onend=()=>finish(null,'NO_SPEECH');
   if(!onReady()){finish(null,'CANCELLED');return;}
   onStatus('LISTENING');rec.start();
  }catch{finish(null,'CAPTURE_FAILED');}
 });
}
