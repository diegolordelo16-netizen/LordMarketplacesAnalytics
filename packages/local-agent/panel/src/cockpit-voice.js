/** Lord Voz de Bordo: síntese de voz local e sob demanda; não usa o microfone. */
export function chooseBrazilianVoice(voices){
  const local=voices.filter(v=>v?.localService===true&&/^pt-br$/i.test(v.lang?.replace('_','-')??''));
  return local.find(v=>v.default)||local[0]||null;
}

export function buildBoardBrief({extension,tasks,health,loading}={}){
  const lines=['Central de bordo do Lord Analytics. À disposição.'];
  if(loading){lines.push('Ainda estou consultando os sistemas. Volte em instantes para um briefing completo.');return lines.join(' ');}
  if(health==='Sem alertas locais')lines.push('O diagnóstico local não registrou alertas.');
  else if(health==='Atenção')lines.push('Há avisos de sistema que merecem atenção.');
  else if(health==='Crítico')lines.push('Atenção. O diagnóstico local indica um estado crítico.');
  else lines.push('Ainda não tenho o diagnóstico dos sistemas.');
  if(extension==='Conectada')lines.push('A extensão está conectada.');
  else if(extension==='Sem sinal')lines.push('A extensão está sem sinal. Confira a aba de coletas.');
  else lines.push('O estado da extensão ainda não está disponível.');
  if(/^\d{1,3}(?:\.\d{3})*$/.test(tasks??'')){
    const count=Number(tasks.replaceAll('.',''));
    lines.push(count===0?'Não há tarefas em execução.':count===1?'Há uma tarefa em execução.':`Há ${count} tarefas em execução.`);
  }
  return lines.join(' ');
}

function currentReport(root){
  const pulse=root.querySelector('.lord-pulse-grid');
  if(!pulse||pulse.getAttribute('aria-busy')==='true')return buildBoardBrief({loading:true});
  const values=new Map(Array.from(pulse.querySelectorAll('.lord-pulse-item')).map(el=>[
    el.querySelector('.l')?.textContent.trim(),el.querySelector('.v')?.textContent.trim()
  ]));
  return buildBoardBrief({health:values.get('Saúde do sistema'),extension:values.get('Extensão'),tasks:values.get('Tarefas em execução')});
}

function connectVoice(root){
  const synth=globalThis.speechSynthesis;
  let active=null, controls=null, timer=0;
  const stop=()=>{
    const prior=active;
    active=null;
    clearTimeout(timer);
    if(prior&&synth){synth.cancel();}
    if(controls){
      controls.button.textContent='Ouvir briefing';
      controls.button.removeAttribute('data-speaking');
    }
  };
  const mount=()=>{
    if(controls&&!controls.panel.isConnected){stop();controls=null;}
    if(controls)return;
    const actions=root.querySelector('.exec-hero-actions')||root.querySelector('.exec-hero-content');
    if(!actions)return;
    const panel=document.createElement('div');panel.className='lord-voice-controls';
    const button=document.createElement('button');button.type='button';button.className='btn exec-hero-button lord-voice-button';
    button.textContent='Ouvir briefing';
    const status=document.createElement('small');status.className='lord-voice-status';status.setAttribute('role','status');
    const transcript=document.createElement('p');transcript.className='lord-voice-transcript';transcript.hidden=true;
    Object.assign(panel.dataset,{voiceBoard:'true'});panel.append(button,status,transcript);actions.append(panel);
    controls={button,panel};
    button.addEventListener('click',()=>{
      if(active){stop();status.textContent='Narração interrompida.';return;}
      const text=currentReport(root);
      transcript.textContent=text;transcript.hidden=false;
      const voice=synth&&typeof globalThis.SpeechSynthesisUtterance==='function'?chooseBrazilianVoice(synth.getVoices()):null;
      if(!voice){
        status.textContent='Nenhuma voz local em português do Brasil disponível. O briefing está abaixo em texto.';
        return;
      }
      if(synth.speaking||synth.pending){
        status.textContent='Já existe uma narração neste navegador. Tente de novo quando ela terminar.';
        return;
      }
      const utterance=new SpeechSynthesisUtterance(text);
      utterance.voice=voice;utterance.lang='pt-BR';utterance.rate=.91;utterance.pitch=.85;utterance.volume=.85;
      const complete=(failed=false)=>{
        if(active!==utterance)return;
        active=null;clearTimeout(timer);
        button.textContent='Ouvir briefing';button.removeAttribute('data-speaking');
        status.textContent=failed?'Não consegui reproduzir a voz. O briefing continua em texto.':'Briefing concluído.';
      };
      utterance.onend=()=>complete();
      utterance.onerror=()=>complete(true);
      active=utterance;button.textContent='Parar briefing';button.dataset.speaking='true';
      status.textContent='Narrando em português do Brasil.';
      timer=setTimeout(()=>{if(active===utterance){stop();status.textContent='Narração interrompida. O briefing continua em texto.';}},30000);
      try{synth.speak(utterance);}catch{complete(true);}
    });
  };
  // Scope observation to replacement of dashboard views; no auto-play or background tasks.
  const watch=new MutationObserver(mount);
  watch.observe(root,{childList:true});
  document.addEventListener('visibilitychange',()=>{if(document.hidden&&active){const current=controls;stop();if(current)current.panel.querySelector('[role=status]').textContent='Narração interrompida.';}});
  addEventListener('pagehide',stop);
  mount();
}

if(typeof document!=='undefined'){
  const root=document.querySelector('#view');
  if(root)connectVoice(root);
}
