/** Explicit read-only commands. No execution, memory mutation, or external fallback. */
export function classifyAutonomousCommand(text){
 const s=String(text??'').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^\p{L}\p{N} ]/gu,' ').replace(/\s+/g,' ').trim().replace(/^jarvis\s+/,'');
 if(/^(briefing|resumo|status|situacao|como estamos)$/.test(s))return 'BRIEF';
 if(/^(missoes|minhas missoes|mostrar missoes|listar missoes|quantas missoes)$/.test(s))return 'MISSIONS';
 if(/^(oportunidades|mostrar oportunidades|listar oportunidades)$/.test(s))return 'OPPORTUNITIES';
 if(/^(falhas|mostrar falhas|listar falhas)$/.test(s))return 'FAILURES';
 if(/^(consumo|custos|mostrar consumo|mostrar custos)$/.test(s))return 'USAGE';
 if(/^(o que falta|proximo passo|proxima prioridade|o que fazer agora|qual o proximo passo)$/.test(s))return 'NEXT';
 return null;
}
export function autonomousCommandReply(text,summary){
 switch(classifyAutonomousCommand(text)){
 case 'BRIEF':return summary.brief;
 case 'MISSIONS':return summary.missions;
 case 'OPPORTUNITIES':return summary.opportunities;
 case 'FAILURES':return summary.failures;
 case 'USAGE':return summary.usage;
 case 'NEXT':return summary.next??'Próximo passo indisponível. Consulte o estado atual.';
 default:return 'Comando não reconhecido. Use resumo, missões, oportunidades, falhas, consumo ou próximo passo. Nenhuma ação foi executada.';
 }
}
/** Build a read-only briefing from the current authenticated account. No inferred profit,
 * task execution, provider calls or cached commercial advice. */
export function buildAutonomousSummary(data){
 if(!data||!Array.isArray(data.missions)||!Array.isArray(data.opportunities)||!Array.isArray(data.lessons)||!data.profile?.preferences?.name)throw Error('Estado indisponível');
 const missions=data.missions,opportunities=data.opportunities,lessons=data.lessons;
 const active=missions.filter(m=>m.enabled).length;
 const blocked=missions.filter(m=>m.status==='PAUSED'||m.status==='REVIEW');
 const waiting=missions.filter(m=>m.status==='WAITING_BROWSER').length;
 const running=missions.filter(m=>m.status==='RUNNING').length;
 const margin=opportunities.filter(o=>o.tier==='PROTECT_MARGIN').length;
 const stock=opportunities.filter(o=>o.tier==='PROTECT_STOCK').length;
 const evidence=opportunities.filter(o=>o.tier==='COLLECT_EVIDENCE').length;
 const finance=opportunities.filter(o=>o.tier==='RECONCILE_FINANCE').length;
 const review=opportunities.filter(o=>o.tier==='REVIEW_RECOMMENDATIONS').length;
 let next;
 if(blocked.length)next='Revisar '+blocked.length+' missão(ões) suspensa(s) ou em revisão. Verifique os recibos e a autorização antes de retomar.';
 else if(margin)next='Revisar '+margin+' alerta(s) de margem observada. Nenhuma alteração de preço autorizada.';
 else if(stock)next='Revisar '+stock+' alerta(s) de estoque observado. Nenhuma alteração de estoque autorizada.';
 else if(waiting)next='Conferir '+waiting+' missão(ões) aguardando o navegador autorizado.';
 else if(evidence||finance)next='Revisar '+(evidence+finance)+' pendência(s) de evidência ou conciliação.';
 else if(review)next='Revisar '+review+' recomendação(ões) registradas.';
 else if(running)next='Há '+running+' missão(ões) em execução. Consulte novamente após o ciclo.';
 else next='Nenhuma prioridade disponível nesta consulta; isso não comprova ausência de riscos comerciais.';
 return {brief:data.profile.preferences.name+'. '+active+' missões ativas. '+opportunities.length+' prioridades para revisão. '+next+' Nenhuma ação comercial automática.',
 missions:'Missões ativas: '+active+'. Missões suspensas: '+blocked.length+'. Aguardando navegador: '+waiting+'. Em execução: '+running+'.',
 opportunities:'Prioridades para revisão: '+opportunities.length+'. Margem: '+margin+'. Estoque: '+stock+'. Evidências: '+evidence+'. Conciliação: '+finance+'. Recomendações: '+review+'. Consulte a tabela de evidências.',
 failures:'Tipos de falha registrados: '+lessons.length+'. Consulte o histórico operacional.',
 usage:'Etapas concluídas: '+(data.usage?.completed??0)+'. Consultas Qwen hoje: '+(data.usage?.advisorToday??0)+'. IA externa bloqueada nas missões.',next};
}
/** Suppress late responses after account/view/request changes, never reuse a stale snapshot. */
export async function freshAutonomousReply(text,read,current){
 if(!current())return null;
 try{
  if(!classifyAutonomousCommand(text))return autonomousCommandReply(text,{});
  const data=await read();
  if(!current())return null;
  return autonomousCommandReply(text,buildAutonomousSummary(data));
 }catch{return current()?'Não foi possível consultar o estado atual do Jarvis. Nenhuma ação foi executada.':null;}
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
