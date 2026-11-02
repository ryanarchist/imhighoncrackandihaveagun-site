(() => {
  'use strict';
  const endpoint = ['localhost','127.0.0.1'].includes(location.hostname) ? '/api/eyes' : 'https://imhighoncrackandihaveagun-site.vercel.app/api/eyes';
  const $ = s => document.querySelector(s), dialog=$('#eyes-editor'), form=$('#eyes-form');
  const MAX=8*1024*1024, TYPES={txt:'text/plain',pdf:'application/pdf',jpg:'image/jpeg',jpeg:'image/jpeg',png:'image/png',webp:'image/webp',mp3:'audio/mpeg',wav:'audio/wav',ogg:'audio/ogg',webm:'audio/webm',m4a:'audio/mp4'};
  let available=false, completed=false, finalizing=false, mode='overview', files=[], recording=null, recorder=null, stream=null, timer=null, started=0, requesting=false, recordEpoch=0, discard=false, opener=null, busy=false, attempt=null, oldOverflow='';
  const uid=()=>crypto.randomUUID(), token=()=>Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,'0')).join(''), text=(selector,value)=>$(selector).textContent=value;
  async function api(action,body){
    const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),30000);
    try{
      const response=await fetch(`${endpoint}?action=${action}`,{method:body?'POST':'GET',headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined,cache:'no-store',signal:controller.signal});
      const data=await response.json().catch(()=>({}));
      if(!response.ok)throw Object.assign(Error(data.message||'Private storage is unavailable. Your work is still here.'),{status:response.status});
      return data;
    }catch(error){if(error.name==='AbortError')throw Error('The connection timed out. Your work is still here.');throw error;}
    finally{clearTimeout(timeout);}
  }
  function status(message){text('#review-status',message);}
  async function health(){try{const h=await api('health');available=h.accepting===true;}catch{available=false;}text('#eyes-service',available?'Private submissions are open. Nothing is sent until you review and choose Send.':'Sending is not open yet: private submission storage is being connected. You can try the editor, recorder and attachments; nothing will be sent. Keep your own copy before leaving.');text('#editor-service',available?'Your entry is private until you deliberately send it.':'Sending is not open yet. You can try the tools; keep your own copy before leaving.');syncControls();status(available?'Ready when you are.':'Sending is disabled until private storage and owner review are ready. Your entry has not been sent.');}
  function layout(){
    const room=$('.eyes-room'),canvas=$('.eyes-scene-canvas'),small=innerWidth<651;
    const detail=mode==='write'||mode==='record',photo=canvas.querySelector('img');
    const source=detail?'/assets/my-eyes-your-eyes/20261022_034027.jpg':'/assets/my-eyes-your-eyes/20261022_033704-1280.webp';
    if(detail){
      photo.removeAttribute('srcset');
      photo.removeAttribute('sizes');
    }else{
      photo.srcset='/assets/my-eyes-your-eyes/20261022_033704-1280.webp 1280w, /assets/my-eyes-your-eyes/20261022_033704-1920.webp 1920w, /assets/my-eyes-your-eyes/20261022_033704-preview.webp 2560w';
      photo.sizes='(max-width:650px) 100vw, min(96vw, 1400px)';
    }
    if(photo.getAttribute('src')!==source)photo.src=source;
    canvas.classList.toggle('eyes-exact-photo',detail);
    photo.alt=detail?'The original close-up: glowing red microphone beside the burned paper in Ryan’s black typewriter.':'Ryan’s nighttime desk: notebook, red microphone and black typewriter beneath the monitors.';
    const camera=mode==='write'?(small?[270,760,650,670]:[0,680,1153,760]):mode==='record'?[0,650,390,570]:mode==='upload'?[350,530,590,360]:[0,0,2048,1152];
    const [x,y,w,h]=camera,width=room.clientWidth,limit=mode==='overview'?width*1152/2048:Math.max(300,Math.min(mode==='write'&&!small?1100:760,innerHeight-130));
    const scale=Math.min(width/w,limit/h),height=h*scale;
    room.style.height=height+'px';canvas.style.transform=`translate(${(width-w*scale)/2-x*scale}px,${-y*scale}px) scale(${scale})`;
    $('#eyes-writing').style.fontSize=Math.max(9,16/scale)+'px';room.dataset.sceneReady='true';
  }
  function stopRecord(){
    $('.eyes-room').classList.remove('is-recording');
    if(requesting)text('#record-state','Microphone off. Permission request cancelled for this entry.');
    recordEpoch++;
    if(recorder&&recorder.state!=='inactive'){finalizing=true;recorder.stop();}
    stream?.getTracks().forEach(t=>t.stop());stream=null;clearInterval(timer);timer=null;requesting=false;syncControls();
  }
  function syncControls(){
    const locked=busy||completed||!!attempt;
    form.querySelectorAll('input,textarea,button').forEach(el=>el.disabled=locked);
    $('#eyes-writing').readOnly=locked;
    $('#eyes-files').disabled=locked;
    $('#record-start').disabled=locked||requesting||finalizing||recorder?.state==='recording';
    $('#record-stop').disabled=busy||completed||recorder?.state!=='recording';
    $('#record-discard').disabled=locked||!recording;
    $('#eyes-send').disabled=!available||completed||busy||finalizing||!!attempt;
    $('#eyes-retry').disabled=!available||completed||busy||finalizing;
    $('#eyes-download-draft').disabled=busy;
    $('#eyes-new-entry').disabled=busy;
    document.querySelectorAll('#eyes-files-list button').forEach(el=>el.disabled=locked);
  }
  function setMode(next,trigger){
    if(busy)return;if(completed)next='review';document.querySelectorAll('audio').forEach(a=>a.pause());
    if(mode==='record'&&next!=='record')stopRecord();
    if(next==='review'){
      if(!dialog.open){opener=trigger||document.activeElement;oldOverflow=document.body.style.overflow;dialog.showModal();document.body.style.overflow='hidden';}
      $('[data-panel="review"]').hidden=false;renderReview();dialog.scrollTop=0;form.elements.title.focus({preventScroll:true});return;
    }
    if(dialog.open)dialog.close();mode=next;
    document.querySelectorAll('#eyes-inline-tools [data-panel]').forEach(p=>p.hidden=p.dataset.panel!==next);
    $('.eyes-live-paper').hidden=next!=='write';$('.eyes-room').dataset.sceneMode=next;$('.eyes-room').closest('section').dataset.tool=next;
    text('#scene-mode-label',next==='write'?'THE TYPEWRITER · YOUR WORDS ON THE PAPER':next==='record'?'THE MICROPHONE · YOUR OWN VOICE':next==='upload'?'THE NOTEBOOK · SOMETHING YOU KEPT':'Your side of the room.');
    layout();$('.eyes-scene-toolbar').scrollIntoView({block:'start',behavior:'instant'});
    if(next==='write')$('#eyes-writing').focus({preventScroll:true});
    else if(next==='record')$('#record-start').focus({preventScroll:true});
    else if(next==='upload')$('#eyes-files').focus({preventScroll:true});
  }
  document.querySelectorAll('[data-mode]').forEach(b=>b.onclick=()=>setMode(b.dataset.mode,b));
  $('[data-close]').onclick=()=>{if(!busy)dialog.close();};dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault();});
  dialog.addEventListener('close',()=>{stopRecord();document.body.style.overflow=oldOverflow;opener?.focus({preventScroll:true});});
  window.addEventListener('resize',layout);window.visualViewport?.addEventListener('resize',layout);
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!dialog.open&&!busy){setMode('overview');}});
  $('.eyes-room>div>img').addEventListener('load',layout);layout();
  function dirty(){if(!busy&&!attempt)completed=false;}
  $('#eyes-download-writing').onclick=()=>{const blob=new Blob([$('#eyes-writing').value],{type:'text/plain;charset=utf-8'}),url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download='my-eyes-your-eyes-writing.txt';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
  $('#record-download').onclick=()=>{if(!recording)return;const link=document.createElement('a');link.href=recording.url;link.download=recording.file.name;link.click();};form.addEventListener('input',dirty);$('#eyes-writing').addEventListener('input',dirty);
  function entryFiles(){return [...files,...(recording?[recording]:[])];}
  function remove(id){if(busy||completed||attempt)return;const index=files.findIndex(f=>f.id===id);if(index>=0){URL.revokeObjectURL(files[index].url);files.splice(index,1);}dirty();renderFiles();}
  function list(container,items,removable){container.replaceChildren();for(const file of items){const li=document.createElement('li');li.append(document.createTextNode(`${file.file.name} · ${(file.file.size/1024/1024).toFixed(2)} MB`));if(file.mime.startsWith('audio/')){const audio=document.createElement('audio');audio.controls=true;audio.src=file.url;li.append(audio);}const download=document.createElement('a');download.href=file.url;download.download=file.file.name;download.textContent='Download';download.className='eyes-file-download';li.append(download);if(removable){const button=document.createElement('button');button.type='button';button.textContent='Remove';button.setAttribute('aria-label','Remove '+file.file.name);button.onclick=()=>remove(file.id);li.append(button);}container.append(li);}}
  function renderFiles(){list($('#eyes-files-list'),files,true);syncControls();}
  $('#eyes-files').onchange=e=>{if(busy||completed||attempt)return;const errors=[];for(const file of e.target.files){const ext=file.name.split('.').pop().toLowerCase(),mime=TYPES[ext];if(!mime){errors.push(file.name+': unsupported format.');continue;}if(!file.size||file.size>MAX){errors.push(file.name+': use a nonempty file up to 8 MB.');continue;}if(entryFiles().length>=4){errors.push('Use up to four files including your recording.');break;}files.push({id:uid(),file,mime,url:URL.createObjectURL(file)});}e.target.value='';text('#file-error',errors.join(' '));dirty();renderFiles();};
  function discardRecording(){if(recording)URL.revokeObjectURL(recording.url);recording=null;$('#record-playback').pause();$('#record-playback').removeAttribute('src');$('#record-playback').hidden=true;$('#record-discard').disabled=true;$('#record-download').hidden=true;dirty();}
  $('#record-discard').onclick=()=>{if(busy||completed||attempt)return;discard=true;stopRecord();discardRecording();text('#record-state','Recording discarded. Microphone off.');};
  $('#record-stop').onclick=stopRecord;
  $('#record-start').onclick=async()=>{if(busy||completed||attempt||requesting||finalizing||recorder?.state==='recording')return;if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder){text('#record-error','This browser cannot record here. Use Upload audio instead.');return;}if(entryFiles().length>=4&&!recording){text('#record-error','Remove an attachment before adding a recording.');return;}requesting=true;const epoch=++recordEpoch;$('#record-start').disabled=true;text('#record-error','');text('#record-state','Waiting for microphone permission…');try{const acquired=await navigator.mediaDevices.getUserMedia({audio:true});if(epoch!==recordEpoch||mode!=='record'){acquired.getTracks().forEach(t=>t.stop());return;}stream=acquired;discardRecording();discard=false;const mime=['audio/webm;codecs=opus','audio/ogg;codecs=opus','audio/mp4'].find(t=>MediaRecorder.isTypeSupported(t));if(!mime){stopRecord();text('#record-error','This browser’s recording format is not supported yet. Upload an MP3, WAV or OGG recording instead.');return;}recorder=new MediaRecorder(stream,{mimeType:mime,audioBitsPerSecond:96000});const chunks=[];let bytes=0;recorder.ondataavailable=e=>{if(e.data.size){chunks.push(e.data);bytes+=e.data.size;if(bytes>=MAX)stopRecord();}};recorder.onstop=()=>{stream?.getTracks().forEach(t=>t.stop());stream=null;clearInterval(timer);finalizing=false;syncControls();if(discard)return;const base=mime.split(';')[0],blob=new Blob(chunks,{type:base});if(!blob.size||blob.size>MAX){text('#record-error','The recording was empty or exceeded 8 MB. Please re-record or upload audio.');return;}const file=new File([blob],`voice-entry.${base==='audio/ogg'?'ogg':base==='audio/mp4'?'m4a':'webm'}`,{type:base});recording={id:uid(),file,mime:base,url:URL.createObjectURL(file)};$('#record-playback').src=recording.url;$('#record-playback').hidden=false;$('#record-discard').disabled=false;$('#record-download').hidden=false;text('#record-state','Recording stopped. Microphone off. Listen before sending.');dirty();syncControls();if(dialog.open)renderReview();};recorder.onerror=()=>{discard=true;stopRecord();text('#record-error','Recording failed. Try again or upload audio.');};started=Date.now();text('#record-time','0:00');recorder.start(500);$('#record-stop').disabled=false;text('#record-state','Recording — microphone on.');$('.eyes-room').classList.add('is-recording');timer=setInterval(()=>{const secs=Math.floor((Date.now()-started)/1000);text('#record-time',`${Math.floor(secs/60)}:${String(secs%60).padStart(2,'0')}`);if(secs>=180)stopRecord();},250);}catch{stopRecord();text('#record-error','Microphone access was denied or unavailable. Nothing was recorded. You can upload audio instead.');text('#record-state','Microphone off.');}finally{if(epoch===recordEpoch)requesting=false;syncControls();}};
  function renderReview(){text('#review-writing',$('#eyes-writing').value||'No written entry added.');list($('#review-files'),files,false);const holder=$('#review-recording');holder.replaceChildren();if(recording){const p=document.createElement('p');p.textContent='Your voice recording';const a=document.createElement('audio');a.src=recording.url;a.controls=true;const download=document.createElement('a');download.href=recording.url;download.download=recording.file.name;download.textContent='Download your recording';download.className='eyes-file-download';holder.append(p,a,download);}const named=form.elements.attribution.value!=='anonymous';$('#credit-label').hidden=!named;form.elements.credit.required=named;}
  form.elements.attribution.forEach(r=>r.onchange=renderReview);
  function upload(url,item,index,total){return new Promise((resolve,reject)=>{const xhr=new XMLHttpRequest();xhr.open('PUT',url);xhr.setRequestHeader('Content-Type',item.mime);xhr.setRequestHeader('x-upsert','false');xhr.upload.onprogress=e=>{if(e.lengthComputable)$('#upload-progress').value=(index+e.loaded/e.total)/total*90;};xhr.onload=()=>(xhr.status>=200&&xhr.status<300)||xhr.status===409?resolve():reject(Error('An attachment upload failed. Your writing and files are still here.'));xhr.onerror=()=>reject(Error('Connection lost during upload. Your work is still here.'));xhr.timeout=120000;xhr.ontimeout=()=>reject(Error('Upload timed out. Your work is still here.'));xhr.send(item.file);});}
  function payloadForEntry(){
    return {id:uid(),token:token(),title:form.elements.title.value,text:$('#eyes-writing').value,context:form.elements.context.value,attribution:form.elements.attribution.value,credit:form.elements.credit.value,contact:form.elements.contact.value,permissions:{website:form.elements.website.checked,book:form.elements.book.checked},rights:form.elements.rights.checked,website_url:form.elements.website_url.value,files:entryFiles().map(f=>({id:f.id,name:f.file.name,mime:f.mime,size:f.file.size}))};
  }
  function downloadBlob(blob,name){const url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
  $('#eyes-download-draft').onclick=()=>{
    const copy={format:'my-eyes-your-eyes-draft-v1',downloadedAt:new Date().toISOString(),title:form.elements.title.value,text:$('#eyes-writing').value,context:form.elements.context.value,attribution:form.elements.attribution.value,credit:form.elements.attribution.value==='anonymous'?'':form.elements.credit.value,contact:form.elements.contact.value,permissions:{website:form.elements.website.checked,book:form.elements.book.checked},rights:form.elements.rights.checked,attachments:entryFiles().map(f=>({name:f.file.name,mime:f.mime,size:f.file.size})),note:'A local copy of your typed fields. Download each attachment and voice recording separately. This file is not a submission or receipt.'};
    downloadBlob(new Blob([JSON.stringify(copy,null,2)],{type:'application/json;charset=utf-8'}),'my-eyes-your-eyes-draft.json');
  };
  $('#eyes-new-entry').onclick=()=>{
    if(busy||!completed)return;
    for(const item of entryFiles())URL.revokeObjectURL(item.url);
    files=[];recording=null;attempt=null;completed=false;form.reset();$('#eyes-writing').value='';$('#eyes-writing').readOnly=false;
    $('#record-playback').pause();$('#record-playback').removeAttribute('src');$('#record-playback').hidden=true;$('#record-download').hidden=true;
    $('#eyes-new-entry').hidden=true;$('#eyes-retry').hidden=true;$('#upload-progress').hidden=true;$('#upload-progress').value=0;
    text('#record-state','Microphone off.');text('#record-time','0:00');text('#file-error','');text('#record-error','');
    renderFiles();renderReview();setMode('write');health();
  };
  async function send(){
    if(!available||completed||busy)return;
    if(finalizing){status('Finishing your recording. Wait for playback before sending.');return;}
    if(!attempt&&!form.reportValidity())return;
    if(!attempt&&!$('#eyes-writing').value.trim()&&!entryFiles().length){status('Write something or attach a file first.');return;}
    if(!attempt){const payload=payloadForEntry();attempt={id:payload.id,token:payload.token,payload,items:entryFiles(),done:new Set(),begun:false};}
    busy=true;syncControls();$('#eyes-retry').hidden=true;$('#upload-progress').hidden=false;status('Saving privately. Keep this page open.');
    try{
      if(!attempt.begun){const result=await api('begin',attempt.payload);if(result.id!==attempt.id||result.token!==attempt.token)throw Error('The server has not confirmed this upload session. Retry the same save.');attempt.begun=true;}
      for(let i=0;i<attempt.items.length;i++){
        const item=attempt.items[i];if(attempt.done.has(item.id))continue;
        const ticket=await api('upload',{id:attempt.id,token:attempt.token,fileId:item.id});
        await upload(ticket.url,item,i,Math.max(1,attempt.items.length));attempt.done.add(item.id);
      }
      const saved=await api('finish',{id:attempt.id,token:attempt.token});
      if(saved.saved!==true||saved.reference!==attempt.id)throw Error('The server has not confirmed saving this entry. Your work is still here. Retry the same save.');
      $('#upload-progress').value=100;status(`Saved privately. Your submission reference: ${saved.reference}. It has not been published. Download your copy before starting another entry.`);
      completed=true;attempt=null;$('#eyes-new-entry').hidden=false;
    }catch(error){
      if(error.status===410){attempt=null;status('The upload session expired. Your work is still here; Retry will start a fresh private save.');}
      else if(error.status===400){attempt=null;status(error.message+' Your work is still here. Correct the entry before retrying.');}
      else{if(error.status===409)attempt?.done.clear();status(error.message+' Retry this save before editing so a lost confirmation cannot create a duplicate.');}
      $('#eyes-retry').hidden=false;
    }finally{busy=false;syncControls();}
  }
  form.onsubmit=e=>{e.preventDefault();send();};$('#eyes-retry').onclick=send;
  window.addEventListener('beforeunload',e=>{stopRecord();if(!completed&&($('#eyes-writing').value||entryFiles().length||['title','context','credit','contact'].some(name=>form.elements[name].value))){e.preventDefault();e.returnValue='';}});
  health();
})();
