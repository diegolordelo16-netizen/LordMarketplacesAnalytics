/** Local deterministic recall. Notes remain inert, never executed or copied into provider prompts. */
export type RecallNote={id:string;category:string;body:string;revision:string;updatedAt:string};
const stop=new Set(['para','com','que','por','dos','das','uma','mais','nos','nas','the','and']);
function terms(text:string){
 return new Set(text.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().match(/[\p{L}\p{N}]{3,}/gu)?.filter(x=>!stop.has(x))??[]);
}
export function recallContext(notes:readonly RecallNote[],query:string,limit=5){
 const target=terms(query.slice(0,500));
 const bounded=Math.max(0,Math.min(10,Math.trunc(limit)||0));
 const ranked=notes.slice(0,100).map(note=>{
  const tokens=terms(note.body);
  const match=[...target].filter(x=>tokens.has(x)).length;
  const relevance=match*3+(note.category==='CONSTRAINT'?2:note.category==='GOAL'?1:0);
  return {note,relevance,match};
 }).filter(x=>x.match>0||x.note.category==='CONSTRAINT')
 .sort((a,b)=>b.relevance-a.relevance||b.note.updatedAt.localeCompare(a.note.updatedAt)||a.note.id.localeCompare(b.note.id));
 const selected=ranked.slice(0,bounded);
 // Keep at least one confirmed constraint visible even when relevant goals
 // fill every slot. Notes remain inert; the independent full-context review
 // flag still covers constraints outside this bounded recall.
 if(bounded>0&&!selected.some(x=>x.note.category==='CONSTRAINT')){
  const constraint=ranked.find(x=>x.note.category==='CONSTRAINT');
  if(constraint)selected.splice(Math.max(0,selected.length-1),1,constraint);
 }
 return selected.map(({note,relevance})=>({...note,relevance}));
}
