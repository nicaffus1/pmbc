import { db } from "./firebase.js";
import { PUSH_SENDER_URL } from "./push-sender-config.js";
import { collection, doc, getDocs, onSnapshot, setDoc, runTransaction, query, where, deleteDoc } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
const defaultRoles=[["adult","Adult"],["young-adult","Young Adult"],["teen","Teen"],["primary","Primary"],["tiny-tots","Tiny Tots"],["superintendent","Devotion / Superintendent"],["piano","Piano Player"],["song","Song Leader"],["sound","Sound Tech"],["special","Special Music"],["scripture","Closing Scripture"]];
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const dateKey=d=>d.toISOString().slice(0,10);
function nextService(weekday=0){const p=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Chicago",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date());const get=t=>p.find(x=>x.type===t).value;const d=new Date(get("year")+"-"+get("month")+"-"+get("day")+"T12:00:00Z");d.setUTCDate(d.getUTCDate()+(7+weekday-d.getUTCDay())%7);return dateKey(d);}
export function mountSundayRoster(root,user,profile){
 if(!root)return ()=>{};
 const admin=profile.role==="admin";let service="Sunday", day=nextService(), regular=new Map(), overrides=new Map(), members=[], ready=false, weekReady=false, error="", busy=false, disposed=false, weekStop=()=>{}, requestStop=()=>{}, requests=[], requestReady=false, backups=new Map(), backupStop=()=>{}, feedback="", template=new Map(), templateReady=false, templateStop=()=>{};
 const sunday=()=>nextService(service==="Wednesday"?3:0);
 const groupLabels={school:"Sunday School",worship:"Worship Service",teachers:"Teachers",meals:"Midweek Meal Providers"};
 const groups=()=>service==="Wednesday"?["teachers","meals"]:["school","worship"];
 const defaults=new Map(defaultRoles.map(([id,label],i)=>[id,{id,label,group:i<5?"school":"worship",start:"",end:"",order:i}]));
 defaults.set("wed-teacher",{id:"wed-teacher",label:"Teacher",group:"teachers",start:"",end:"",order:0});
 defaults.set("wed-meal",{id:"wed-meal",label:"Meal Provider",group:"meals",start:"",end:"",order:1});
 const definitions=()=>{const all=new Map(defaults);for(const [id,data] of template)all.set(id,{id,...data});return [...all.values()].sort((a,b)=>a.order-b.order||a.label.localeCompare(b.label));};
 const activeRoles=date=>definitions().filter(p=>groups().includes(p.group)&&(!p.start||p.start<=date)&&(!p.end||date<p.end));
 const templateRef=id=>doc(db,"sundayTemplate",id);
 function templateUI(){
  if(!admin||!templateReady)return "";
  const effective=sunday(), positions=activeRoles(effective), disabled=busy?"disabled":"";
  return '<section class="card roster-card roster-template"><h2>'+service+' Service Template</h2><p class="muted">Manage recurring positions. Changes start '+esc(effective)+' and apply to subsequent '+service+'s.</p>'+groups().map(group=>'<h3 class="roster-group">'+esc(groupLabels[group])+'</h3>'+positions.filter(p=>p.group===group).map(p=>'<div class="roster-entry roster-template-row"><strong>'+esc(p.label)+'</strong><button type="button" data-remove-template="'+esc(p.id)+'" '+disabled+'>Remove</button></div>').join("")).join("")+'<h3 class="roster-group">Add position</h3><label>Position name<input class="field" id="templateRoleName" maxlength="80" placeholder="Enter a position name"></label><label>Section<select class="field" id="templateRoleGroup">'+groups().map(g=>'<option value="'+g+'">'+esc(groupLabels[g])+'</option>').join("")+'</select></label><button class="button" type="button" data-add-template="1" '+disabled+'>Add position</button></section>';
 }
 const isLeader=id=>(backups.get(id)?.leaderUids||[]).includes(user.uid);
 const canManage=id=>admin||isLeader(id);
 const isApprovedSub=id=>(backups.get(id)?.uids||[]).includes(user.uid)&&regular.get(id)?.uid!==user.uid;
 const dateLabel=date=>new Date(date+"T12:00:00Z").toLocaleDateString("en-US",{weekday:"long",month:"long",day:"numeric",timeZone:"UTC"});
 const ref=(id)=>doc(db,"sundayRoles",id);
 const weekRef=(id,date=day)=>doc(db,"sundayWeeks",date,"roles",id);
 const opts=(selected,choices=members)=>'<option value="">Unassigned</option>'+choices.map(m=>'<option value="'+esc(m.id)+'" '+(selected===m.id?"selected":"")+'>'+esc(m.name)+'</option>').join("");
 const name=(uid,fallback)=>members.find(m=>m.id===uid)?.name||fallback||"Assigned member";
 const subChoices=(id,r,w)=>{const map=new Map((admin?members:[...(backups.get(id)?.uids||[]).map(uid=>({id:uid,name:backups.get(id)?.names?.[uid]||"Approved substitute"})),...Array.from(regular.values()).filter(x=>x.uid).map(x=>({id:x.uid,name:x.name}))]).map(m=>[m.id,m]));if(w.substituteUid&&!map.has(w.substituteUid))map.set(w.substituteUid,{id:w.substituteUid,name:w.substituteName||"Assigned substitute"});return [...map.values()].filter(m=>m.id!==r.uid).sort((a,b)=>a.name.localeCompare(b.name));};
 const actual=(id)=>{const r=regular.get(id)||{},w=overrides.get(id)||{};return {r,w,uid:w.substituteUid||(!w.unavailable?r.uid:"")||"",label:w.substituteUid?name(w.substituteUid,w.substituteName):!w.unavailable&&r.uid?name(r.uid,r.name):"Substitute needed"};};
 async function alertRoster(event,date,role,requester){
  try{
   const token=await user.getIdToken();
   const broadcastId=event==="broadcast"?crypto.randomUUID():undefined;
   let offset=0, sent=0, failed=0;
   for(let i=0;i<20;i++){
    const response=await fetch(PUSH_SENDER_URL.replace(/\/$/,"")+"/roster-alert",{method:"POST",headers:{Authorization:"Bearer "+token,"content-type":"application/json"},body:JSON.stringify({event,date,role,requester,broadcastId,offset})});
    const data=await response.json().catch(()=>({}));
    if(!response.ok)throw Error(data.error||"Phone sender unavailable");
    sent+=Number(data.sent||0);failed+=Number(data.failed||0);
    if(data.done||data.nextOffset==null)break;
    offset=data.nextOffset;
   }
   feedback="Roster saved. Phone alerts: "+sent+" accepted, "+failed+" failed. In-app notice processed.";
  }catch(e){feedback=(event==="broadcast"?"Alert could not be sent. ":"Roster saved, but phone alert failed. ")+(e.message||"Please try again.");}
 }
 function backupUI(id,uid){
  if(!admin)return "";
  const r=regular.get(id)||{},config=backups.get(id)||{},selected=new Set((config.uids||[]).filter(x=>x!==r.uid)),leaders=new Set(config.leaderUids||[]);
  const registered=members.filter(m=>!m.id.startsWith("roster:"));
  return '<details data-backup-panel="'+id+'" class="roster-backups"><summary>Approved substitutes ('+selected.size+')</summary><p class="muted">These members receive an invitation to serve when the regularly assigned person is unavailable.</p>'+registered.filter(m=>m.id!==r.uid).map(m=>'<label><input type="checkbox" data-backup-role="'+id+'" value="'+esc(m.id)+'" '+(selected.has(m.id)?"checked":"")+' '+(busy?"disabled":"")+'>'+esc(m.name)+'</label>').join("")+'<h4>Authorized ministry leaders</h4><p class="muted">Can manage temporary replacements for this position, not permanent assignments.</p>'+registered.map(m=>'<label><input type="checkbox" data-leader-role="'+id+'" value="'+esc(m.id)+'" '+(leaders.has(m.id)?"checked":"")+' '+(busy?"disabled":"")+'>'+esc(m.name)+'</label>').join("")+'<button type="button" data-save-backups="'+id+'" '+(busy?"disabled":"")+'>Save approved substitutes & leaders</button></details>'+(!uid&&day>=sunday()?'<button type="button" data-broadcast="'+id+'" '+(busy?"disabled":"")+'>Notify all members of opening</button>':"");
 }
 const requestRef=(date,id,uid)=>doc(db,"sundayRequests",date+"_"+id+"_"+uid);
 function requestUI(id,uid){
  if(!requestReady)return "";
  const own=requests.find(x=>x.role===id&&x.uid===user.uid);
  const pending=requests.filter(x=>x.role===id&&x.status==="pending");
  const disabled=busy?"disabled":"";
  let html="";
  if(!uid&&day>=sunday()&&!admin&&!own&&regular.get(id)?.uid!==user.uid&&!(isApprovedSub(id)&&overrides.get(id)?.unavailable))html+='<button type="button" data-request="'+id+'" '+disabled+'>Request to serve</button>';
  if(own?.status==="pending")html+='<p class="muted">Your request is pending approval.</p><button type="button" data-withdraw="'+id+'" '+disabled+'>Withdraw request</button>';
  if(own?.status==="declined")html+='<p class="muted">Your request was declined.</p>';
  if(own?.status==="approved"&&uid===user.uid)html+='<p class="muted">Your request was approved.</p>';
  if(admin&&pending.length)html+='<div style="margin-top:8px"><strong>'+pending.length+' pending request(s)</strong>'+pending.map(p=>'<div style="margin:8px 0"><span>'+esc(p.name)+'</span><div style="display:flex;gap:8px">'+(!uid&&day>=sunday()?'<button type="button" data-approve="'+esc(p.id)+'" '+disabled+'>Approve</button>':"")+'<button type="button" data-decline="'+esc(p.id)+'" '+disabled+'>Decline</button></div></div>').join("")+'</div>';
  return html;
 }
 function render(){
 if(disposed)return;
 const expanded=[...root.querySelectorAll("details[data-role-panel][open],details[data-backup-panel][open]")].map(el=>[el.hasAttribute("data-role-panel")?"data-role-panel":"data-backup-panel",el.dataset.rolePanel||el.dataset.backupPanel]);
 const roles=activeRoles(day).sort((a,b)=>groups().indexOf(a.group)-groups().indexOf(b.group)||a.order-b.order);
 const count=roles.filter(p=>actual(p.id).uid).length;
 const disabled=busy?"disabled":"";
 const roleRow=({id,label,group},i)=>{
  const {r,w,uid,label:person}=actual(id);
  const own=r.uid===user.uid;
  const pending=requests.filter(p=>p.role===id&&p.status==="pending").length;
  const manager=canManage(id),teaching=group==="school"||group==="teachers";
  const availability=(admin||own)&&r.uid?'<div class="roster-availability" role="group" aria-label="Availability for '+esc(dateLabel(day))+'"><button type="button" data-availability="'+id+'" data-value="available" aria-pressed="'+(!w.unavailable)+'" '+disabled+'>Available</button><button type="button" data-availability="'+id+'" data-value="unavailable" aria-pressed="'+!!w.unavailable+'" '+disabled+'>Unavailable</button></div>':"";
  const claim=!uid&&w.unavailable&&isApprovedSub(id)&&day>=sunday()?'<button class="roster-claim" type="button" data-claim="'+id+'" '+disabled+'>Claim this service</button>':"";
  const status=w.substituteUid?"Substitute assigned":uid?"Filled":"Needs volunteer";
  const subSection=(w.unavailable||(!r.uid&&w.substituteUid))?'<h4>Substitute for this service</h4><p class="muted">Temporary replacement for this service only.</p><select class="field" aria-label="Substitute for '+esc(dateLabel(day))+'" data-sub="'+id+'" '+disabled+'>'+opts(w.substituteUid,subChoices(id,r,w))+'</select>':"";
  const settings=manager?'<details class="roster-manage" data-role-panel="'+id+'"><summary aria-label="Manage '+esc(label)+'">Manage'+(pending?' · '+pending+' pending':'')+' <span aria-hidden="true">⌄</span></summary><div class="roster-settings"><p class="roster-managed-date">'+esc(dateLabel(day))+'</p>'+(admin?'<label>Regular '+(teaching?"teacher":"volunteer")+'<select class="field" data-regular="'+id+'" '+disabled+'>'+opts(r.uid)+'</select></label><p class="muted">Automatically carries forward each week until an administrator changes it.</p>':'<p class="muted">Regular '+(teaching?"teacher":"volunteer")+': '+esc(r.uid?name(r.uid,r.name):"Unassigned")+'</p>')+(availability?'<h4>Weekly availability</h4>'+availability:(!r.uid?'<p class="muted">No regular assignment.</p>':""))+subSection+backupUI(id,uid)+requestUI(id,uid)+claim+'</div></details>':"";
  return (i===0||roles[i-1].group!==group?'<h3 class="roster-group">'+esc(groupLabels[group])+'</h3>':"")+'<div class="roster-entry"><div class="roster-entry-head"><div class="roster-person"><strong>'+esc(label)+'</strong><span class="muted">'+esc(uid?person:"Needs volunteer")+'</span></div><span class="roster-status '+(uid?"is-filled":"is-open")+'">'+esc(status)+'</span></div>'+ (manager?settings:('<div class="roster-member-actions">'+(availability?'<p class="roster-managed-date">'+esc(dateLabel(day))+'</p>'+availability:"")+claim+requestUI(id,uid)+'</div>'))+'</div>';

 };
 root.innerHTML='<style>'+
 '.roster-service-tabs{display:flex;gap:6px;background:#8799ad18;border-radius:10px;padding:4px;margin:0 0 16px}.roster-service-tabs button{flex:1;border:0;border-radius:8px;padding:10px 6px;background:transparent;color:inherit;font-weight:600}.roster-service-tabs button[aria-pressed=true]{background:#168a94;color:white}.roster-card{margin:0 0 20px;padding:16px;border:1px solid #8799ad55;border-radius:16px}.roster-template-row{display:flex;align-items:center;justify-content:space-between;gap:12px}.roster-template-row button{color:#b44b4b;border:1px solid #b44b4b55;border-radius:8px;background:transparent;padding:8px 10px;font-size:.8rem}.roster-template label{display:block;margin:10px 0}.roster-template h2{margin-bottom:8px}.roster-card h2{margin:0;font-size:1.18rem}.roster-week{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:14px 0}.roster-week button{border:1px solid #8799ad55;border-radius:9px;background:transparent;color:inherit;min-width:40px;min-height:38px;font-size:1.2rem}.roster-count{margin:0 0 8px;font-size:.92rem}.roster-card progress{width:100%;height:8px;accent-color:#168a94}.roster-group{font-size:1rem;margin:18px 0 3px}.roster-entry{border-bottom:1px solid #8799ad40;padding:11px 0}.roster-entry:last-child{border-bottom:0}.roster-entry-head{display:flex;justify-content:space-between;align-items:flex-start;gap:10px}.roster-person{display:flex;flex-direction:column;gap:2px;min-width:0;overflow-wrap:anywhere}.roster-person strong{font-size:1rem}.roster-person span{font-size:.88rem}.roster-status{font-size:.78rem;font-weight:700;white-space:nowrap;border-radius:999px;padding:4px 9px;line-height:1.4}.roster-status.is-filled{color:#187649;background:#2aab6518}.roster-status.is-open{color:#a35d0b;background:#e6a23c26}.dark-mode .roster-status.is-filled{color:#8cdeb0}.dark-mode .roster-status.is-open{color:#ffd18a}.roster-manage{margin-top:5px}.roster-manage>summary{list-style:none;cursor:pointer;display:table;margin-left:auto;padding:5px 0 5px 12px;color:inherit;font-size:.8rem;font-weight:600;opacity:.8}.roster-manage>summary::-webkit-details-marker{display:none}.roster-manage[open]>summary span{display:inline-block;transform:rotate(180deg)}.roster-settings{padding:12px;margin-top:5px;border:1px solid #8799ad40;border-radius:10px;background:#8799ad0d}.roster-settings h4{font-size:.82rem;margin:12px 0 6px}.roster-settings h4:first-child{margin-top:0}.roster-settings label{display:block;font-size:.85rem;margin:8px 0}.roster-settings button,.roster-member-actions button,.roster-action{border:1px solid #8799ad66;background:transparent;color:inherit;border-radius:8px;padding:8px 12px;font-size:.82rem;min-height:36px;cursor:pointer}.roster-member-actions:empty{display:none}.roster-member-actions{margin-top:8px}.roster-backups{margin:12px 0}.roster-backups summary{font-size:.85rem;font-weight:600;cursor:pointer}.roster-settings p,.roster-member-actions p{font-size:.82rem;margin:6px 0}.roster-settings button:disabled,.roster-member-actions button:disabled{opacity:.5}'+
 '</style><style> .roster-card:not(.roster-template){padding:14px} .roster-card .roster-service-tabs{margin-bottom:12px} .roster-card .roster-week{margin:10px 0} .roster-card .roster-group{margin:14px 0 3px} .roster-card:not(.roster-template) .roster-entry{padding:9px 0;position:relative} .roster-card:not(.roster-template) .roster-entry-head{gap:8px} .roster-card .roster-person{gap:2px;line-height:1.35} .roster-card .roster-status{padding:3px 8px} .roster-card .roster-entry:has(>.roster-manage) .roster-person{padding-right:4px} .roster-card .roster-entry:has(>.roster-manage) .roster-entry-head{padding-right:0} .roster-card .roster-entry:has(>.roster-manage) .roster-person{flex:1;padding-right:8px} .roster-card .roster-entry:has(>.roster-manage) .roster-status{margin-bottom:19px} .roster-card .roster-manage{margin:0} .roster-card .roster-manage>summary{position:absolute;right:0;top:30px;display:flex;align-items:center;gap:4px;min-height:28px;padding:0 2px 0 8px;font-size:.78rem;line-height:1.2;opacity:.9;max-width:48%;text-align:right;justify-content:flex-end} .roster-card .roster-entry:has(>.roster-manage) .roster-person{min-width:0;max-width:calc(100% - 140px)} .roster-card .roster-entry:has(>.roster-manage>summary[aria-label]) .roster-entry-head{min-height:48px} .roster-card .roster-manage[open] .roster-settings{margin-top:5px} .roster-card .roster-member-actions{margin-top:5px} .roster-availability{display:flex;gap:4px;background:#8799ad18;border-radius:8px;padding:3px}.roster-availability button{flex:1;min-height:36px;border:0!important;padding:5px 8px!important;border-radius:6px!important}.roster-availability button[aria-pressed=true]{background:#126477!important;color:white!important}.roster-managed-date{font-size:.8rem;font-weight:600;margin:4px 0!important}.roster-card .roster-status{white-space:normal;text-align:right;max-width:140px}.roster-claim{font-weight:700}.roster-backups label{display:flex;align-items:center;gap:8px}.roster-backups input{margin:0}  .roster-card .roster-member-actions:empty{display:none} @media(max-width:350px){.roster-card:not(.roster-template){padding:11px}.roster-card .roster-manage>summary{font-size:.74rem}.roster-card .roster-person strong{font-size:.94rem}} </style><section class="card roster-card"><div class="roster-service-tabs" role="group" aria-label="Service day"><button type="button" data-service="Sunday" aria-pressed="'+(service==="Sunday")+'">Sunday</button><button type="button" data-service="Wednesday" aria-pressed="'+(service==="Wednesday")+'">Wednesday</button></div><h2>'+service+' Service Roster</h2><div class="roster-week"><button type="button" data-week="-7" aria-label="Previous service">‹</button><strong>'+esc(new Date(day+"T12:00:00Z").toLocaleDateString("en-US",{weekday:"long",month:"long",day:"numeric",timeZone:"UTC"}))+'</strong><button type="button" data-week="7" aria-label="Next service">›</button></div>'+(error?'<p class="error" role="alert">'+esc(error)+'</p>':"")+(feedback?'<p class="notice" role="status">'+esc(feedback)+'</p>':"")+(!ready||!weekReady||!templateReady?'<p class="muted">Loading roster…</p>':'<p class="roster-count"><strong>'+count+' of '+roles.length+' filled</strong> · '+(roles.length-count)+' open</p><progress aria-label="Positions filled" value="'+count+'" max="'+Math.max(1,roles.length)+'"></progress>'+(roles.map(roleRow).join("")||'<p class="muted">No positions scheduled.</p>'))+'</section>'+templateUI();
 for(const [attr,id] of expanded){const panel=root.querySelector('['+attr+'="'+id+'"]');if(panel)panel.open=true;}
 }
 function watchWeek(){weekStop();requestStop();requests=[];requestReady=false;overrides=new Map();weekReady=false;render();const current=day;weekStop=onSnapshot(collection(db,"sundayWeeks",current,"roles"),s=>{if(disposed||day!==current)return;overrides=new Map(s.docs.map(d=>[d.id,d.data()]));weekReady=true;render();},()=>{error="Service roster unavailable. Please contact an administrator.";render();});
 const base=collection(db,"sundayRequests");
 const q=admin?query(base,where("date","==",current)):query(base,where("date","==",current),where("uid","==",user.uid));
 requestStop=onSnapshot(q,s=>{if(disposed||day!==current)return;requests=s.docs.map(d=>({id:d.id,...d.data()}));requestReady=true;render();},()=>{if(disposed||day!==current)return;error="Unable to load serving requests.";render();});
 }
 async function save(fn){if(busy)return;busy=true;error="";feedback="";render();try{await fn();}catch(e){error="Unable to save roster: "+(e.code||e.message);}finally{busy=false;render();}}
 const click=e=>{const b=e.target.closest("button");if(!b||busy)return;
 const date=day;
 if(b.dataset.service&&["Sunday","Wednesday"].includes(b.dataset.service)){service=b.dataset.service;day=sunday();error="";feedback="";watchWeek();return;}
 if(admin&&b.dataset.addTemplate){
  const label=root.querySelector("#templateRoleName")?.value.trim(),group=root.querySelector("#templateRoleGroup")?.value;
  if(!label||label.length>80||!groups().includes(group)){error="Enter a valid position name.";render();return;}
  const effective=sunday();
  const id="custom-"+crypto.randomUUID();
  save(()=>setDoc(templateRef(id),{label,group,start:effective,end:"",order:Date.now()}));return;
 }
 if(admin&&b.dataset.removeTemplate){
  const p=activeRoles(sunday()).find(p=>p.id===b.dataset.removeTemplate);
  if(!p||!confirm("Remove "+p.label+" from the template starting "+sunday()+"? Prior services and saved assignments will not be deleted."))return;
  save(()=>setDoc(templateRef(p.id),{label:p.label,group:p.group,start:p.start,end:sunday(),order:p.order}));return;
 }
 if(admin&&b.dataset.saveBackups){
  const id=b.dataset.saveBackups,uids=[...root.querySelectorAll('input[data-backup-role="'+id+'"]:checked')].map(x=>x.value).filter(uid=>uid!==regular.get(id)?.uid),leaderUids=[...root.querySelectorAll('input[data-leader-role="'+id+'"]:checked')].map(x=>x.value);
  if(uids.length>100||leaderUids.length>20){error="Too many selected members.";render();return;}
  const names=Object.fromEntries(members.filter(m=>uids.includes(m.id)).map(m=>[m.id,m.name]));
  save(()=>setDoc(doc(db,"sundayBackups",id),{uids,leaderUids,names}));return;
 }
 if(admin&&b.dataset.broadcast){
  const id=b.dataset.broadcast;if(actual(id).uid||!confirm("Notify all approved members of this opening?"))return;
  save(()=>alertRoster("broadcast",date,id));return;
 }
 if(b.dataset.request){const id=b.dataset.request;if(actual(id).uid||date<sunday()||regular.get(id)?.uid===user.uid)return;save(async()=>{await setDoc(requestRef(date,id,user.uid),{date,role:id,uid:user.uid,name:profile.displayName,status:"pending"});await alertRoster("request",date,id);});return;}
 if(b.dataset.withdraw){save(()=>deleteDoc(requestRef(date,b.dataset.withdraw,user.uid)));return;}
 if(admin&&(b.dataset.approve||b.dataset.decline)){
  const p=requests.find(x=>x.id===(b.dataset.approve||b.dataset.decline));if(!p)return;
  const target=requestRef(date,p.role,p.uid);
  save(async()=>{await runTransaction(db,async tx=>{
   const req=await tx.get(target);if(!req.exists()||req.data().status!=="pending")throw Error("Request is no longer pending.");
   if(b.dataset.decline){tx.update(target,{status:"declined"});return;}
   const rr=await tx.get(ref(p.role)), ww=await tx.get(weekRef(p.role,date)), person=await tx.get(doc(db,"users",p.uid));
   const r=rr.data()||{},w=ww.data()||{};
   if(w.substituteUid||(!w.unavailable&&r.uid))throw Error("This position is already filled.");
   if(person.data()?.status!=="approved")throw Error("Member is no longer approved.");
   tx.set(weekRef(p.role,date),{unavailable:!!w.unavailable,substituteUid:p.uid,substituteName:person.data().displayName});
   tx.update(target,{status:"approved"});
  });if(b.dataset.approve)await alertRoster("approval",date,p.role,p.uid);});return;
 }
 if(b.dataset.claim){
  const id=b.dataset.claim;if(date<sunday()||!isApprovedSub(id)||actual(id).uid)return;
  if(!confirm("Accept this assignment for "+dateLabel(date)+"?"))return;
  save(async()=>{await runTransaction(db,async tx=>{
   const rr=await tx.get(ref(id)),ww=await tx.get(weekRef(id,date)),bb=await tx.get(doc(db,"sundayBackups",id));
   const r=rr.data()||{},w=ww.data()||{};
   if(!r.uid||r.uid===user.uid||!w.unavailable||w.substituteUid||!(bb.data()?.uids||[]).includes(user.uid))throw Error("This opening is no longer available.");
   tx.set(weekRef(id,date),{unavailable:true,substituteUid:user.uid,substituteName:profile.displayName});
  });await alertRoster("filled",date,id,user.uid);});return;
 }
 if(b.dataset.availability){
  const id=b.dataset.availability,r=regular.get(id)||{},unavailable=b.dataset.value==="unavailable";
  if(!r.uid||(!admin&&r.uid!==user.uid)||!!overrides.get(id)?.unavailable===unavailable)return;
  if(!unavailable&&overrides.get(id)?.substituteUid&&!confirm("Restore the regular assignment and remove the temporary replacement for this service?"))return;
  save(async()=>{const opened=await runTransaction(db,async tx=>{
   const rr=await tx.get(ref(id)),ss=await tx.get(weekRef(id,date)),w=ss.data()||{};
   if(!rr.data()?.uid||(!admin&&rr.data().uid!==user.uid))throw Error("Regular assignment changed.");
   if(!!w.unavailable===unavailable)return false;
   tx.set(weekRef(id,date),{unavailable,substituteUid:unavailable?(w.substituteUid||""):"",substituteName:unavailable?(w.substituteName||""):""});
   return unavailable;
  });if(opened&&date>=sunday())await alertRoster("absence",date,id);});return;
 }
 if(b.dataset.week){const d=new Date(day+"T12:00:00Z");d.setUTCDate(d.getUTCDate()+Number(b.dataset.week));day=dateKey(d);watchWeek();}
 };
 const change=e=>{
  const id=e.target.dataset.regular||e.target.dataset.sub;if(!id)return;
  const uid=e.target.value,date=day;
  if(e.target.dataset.regular){
   if(!admin)return;
   const n=members.find(m=>m.id===uid)?.name||"",wasFilled=!!actual(id).uid;
   save(async()=>{await runTransaction(db,async tx=>{
    const bb=await tx.get(doc(db,"sundayBackups",id)),cfg=bb.data()||{};
    tx.set(ref(id),{uid,name:n});
    if(uid&&(cfg.uids||[]).includes(uid)){const uids=cfg.uids.filter(x=>x!==uid),names={...(cfg.names||{})};delete names[uid];tx.set(doc(db,"sundayBackups",id),{uids,leaderUids:cfg.leaderUids||[],names});}
   });if(wasFilled&&!uid&&!actual(id).w.substituteUid&&date>=sunday())await alertRoster("vacancy",date,id);});return;
  }
  if(!canManage(id))return;
  const n=subChoices(id,actual(id).r,actual(id).w).find(m=>m.id===uid)?.name||"";
  if(uid&&!n)return;
  save(async()=>{const changed=await runTransaction(db,async tx=>{
   const rr=await tx.get(ref(id)),ss=await tx.get(weekRef(id,date)),w=ss.data()||{},r=rr.data()||{};
   if(r.uid&&(!w.unavailable||uid===r.uid))throw Error("The regular member must be unavailable before assigning a substitute.");
   if((w.substituteUid||"")===uid)return false;
   tx.set(weekRef(id,date),{unavailable:!!w.unavailable,substituteUid:uid,substituteName:n});return true;
  });if(changed&&date>=sunday())await alertRoster(uid?"filled":"vacancy",date,id,uid);});
 };
 root.addEventListener("click",click);root.addEventListener("change",change);
 const stop=onSnapshot(collection(db,"sundayRoles"),s=>{regular=new Map(s.docs.map(d=>[d.id,d.data()]));ready=true;render();},()=>{error="Sunday roster unavailable. Please contact an administrator.";render();});
 backupStop=onSnapshot(collection(db,"sundayBackups"),snap=>{backups=new Map(snap.docs.map(d=>[d.id,d.data()]));render();},()=>{error="Unable to load backup assignments.";render();});
 if(admin)Promise.all([getDocs(collection(db,"users")),getDocs(collection(db,"rosterMembers"))]).then(([s,m])=>{members=s.docs.filter(d=>d.data().status==="approved").map(d=>({id:d.id,name:d.data().displayName||"Member"})).concat(m.docs.map(d=>({id:"roster:"+d.id,name:d.data().name}))).sort((a,b)=>a.name.localeCompare(b.name));render();}).catch(()=>{error="Unable to load approved members.";render();});
 templateStop=onSnapshot(collection(db,"sundayTemplate"),snap=>{template=new Map(snap.docs.map(d=>[d.id,d.data()]));templateReady=true;render();},()=>{error="Unable to load service template.";render();});
 watchWeek();
 return ()=>{disposed=true;stop();weekStop();requestStop();backupStop();templateStop();root.removeEventListener("click",click);root.removeEventListener("change",change);};
}
