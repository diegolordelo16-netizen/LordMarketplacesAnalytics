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
export async function localRecognitionAvailable(Recognition){
 if(typeof Recognition!=='function'||typeof Recognition.available!=='function'||!('processLocally' in Recognition.prototype))return false;
 let timer;
 try{return await Promise.race([Recognition.available({langs:['pt-BR'],processLocally:true}),new Promise(resolve=>{timer=setTimeout(()=>resolve('unavailable'),5000);})])==='available';}catch{return false;}finally{clearTimeout(timer);}
}
export async function listenLocalCommand(Recognition,onReady=()=>true){
 if(!await localRecognitionAvailable(Recognition)||!onReady())return null;
 return await new Promise(resolve=>{
  let settled=false,rec;
  const finish=value=>{if(settled)return;settled=true;clearTimeout(timer);clearInterval(watch);try{rec?.abort();}catch{}resolve(value);};
  const timer=setTimeout(()=>finish(null),12000);
  const watch=setInterval(()=>{if(!onReady())finish(null);},150);
  try{
   rec=new Recognition();rec.processLocally=true;
   if(rec.processLocally!==true){finish(null);return;}
   rec.lang='pt-BR';rec.continuous=false;rec.interimResults=false;rec.maxAlternatives=1;
   rec.onresult=e=>finish(onReady()?String(e.results?.[0]?.[0]?.transcript??'').slice(0,160):null);
   rec.onerror=()=>finish(null);rec.onend=()=>finish(null);
   if(!onReady()){finish(null);return;}
   rec.start();
  }catch{finish(null);}
 });
}
