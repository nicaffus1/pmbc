import {db} from "./firebase.js";
import {sendPhonePush} from "./notifications.js?v=118";
import {collection,doc,onSnapshot,runTransaction,getDocs,query,where,addDoc,serverTimestamp} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const key=d=>d.toISOString().slice(0,10);
function today(){const p=new Intl.DateTimeFormat("en-CA",{timeZone:"America/Chicago",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date());const g=t=>p.find(x=>x.type===t).value;return g("year")+"-"+g("month")+"-"+g("day");}
export function monthSundays(month){const d=new Date(month+"-01T12:00:00Z");d.setUTCDate(1+(7-d.getUTCDay())%7);const dates=[];while(key(d).slice(0,7)===month){dates.push(key(d));d.setUTCDate(d.getUTCDate()+7);}return dates;}
export function defaultNurseryMonth(day=today()){const current=day.slice(0,7);const sundays=monthSundays(current);if(day<=sundays[sundays.length-1])return current;const d=new Date(current+"-01T12:00:00Z");d.setUTCMonth(d.getUTCMonth()+1);return key(d).slice(0,7);}
const kinds=[["nursery","Nursery"],["cc","Children’s Church"]];
const kindsFor=date=>Number(date.slice(8,10))<=7?kinds:kinds.slice(0,1);
export const monthlySlots=month=>monthSundays(month).flatMap(d=>kindsFor(d).map(([k])=>d+"_"+k));
export function mountNursery(root,user,profile){
 if(!root||profile?.status!=="approved")return ()=>{};
 const admin=profile.role==="admin", params=new URLSearchParams(location.hash.split("?")[1]||""), incoming=params.get("month");
 let followingDefault=!/^\d{4}-(0[1-9]|1[0-2])$/.test(incoming||"");
 let month=followingDefault?defaultNurseryMonth():incoming;
 let disposed=false,stop=()=>{},generation=0,loaded=false,data={},busy=false,message="",members=[],groupList=[],expanded="",selectedGroup="",audienceReady=false;
 const ref=(m=month)=>doc(db,"nurseryMonths",m);
 const slotKey=(date,kind)=>date+"_"+kind;
 const title=()=>new Date(month+"-01T12:00:00Z").toLocaleDateString("en-US",{month:"long",year:"numeric",timeZone:"UTC"});
 const link=()=>location.origin+location.pathname+"#serve?section=nursery&month="+month;
 const upcoming=()=>{const d=new Date(today().slice(0,7)+"-01T12:00:00Z");d.setUTCMonth(d.getUTCMonth()+1);return key(d).slice(0,7);};
 const shareText=()=> "Please sign up to help with Nursery & Children’s Church for "+title()+" at Providence. Choose an open Sunday here: "+link();
 const opts=uid=>'<option value="">Choose member</option>'+members.map(m=>'<option value="'+esc(m.id)+'" '+(uid===m.id?"selected":"")+'>'+esc(m.name)+'</option>').join("");
 const shareIcons={
 bell:'<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/>',
 text:'<path d="M21 11a8 8 0 0 1-8 8H8l-5 3v-6a8 8 0 0 1 10-13 8 8 0 0 1 8 8Z"/>',
 copy:'<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>'
 };
 const icon=k=>'<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+shareIcons[k]+'</svg>';
 const action=(attr,k,label,detail,disabled=false)=>'<button type="button" class="nursery-share-action" '+attr+' '+(disabled?'disabled':'')+'>'+icon(k)+'<span><strong>'+label+'</strong><small>'+detail+'</small></span><span class="nursery-share-chevron" aria-hidden="true">›</span></button>';
 function invitationPanel(published){
  const disabled=busy?'disabled':'';
  return '<section class="nursery-admin nursery-invitation" aria-label="Volunteer signup administration"><div class="nursery-admin-heading"><h3>Volunteer Signups</h3><span class="nursery-signup-state '+(published?'is-open':'is-closed')+'">'+(published?'Open':'Closed')+'</span></div><p class="section-note">'+(published?'Members can sign up for available dates this month.':'Members cannot sign up for this month yet.')+'</p><button type="button" class="button outline nursery-signup-control" data-publish '+disabled+'>'+(published?'Stop accepting signups':'Allow member signups')+'</button><p class="section-note nursery-signup-hint">Existing volunteer assignments are kept either way.</p>'+
  (published?'<div class="nursery-invite-methods"><h3>Invite Volunteers</h3><p class="section-note">Choose how to share the '+esc(title())+' signup.</p><div class="nursery-invite-push"><label for="nurseryInviteAudience">Send app notification to</label><select id="nurseryInviteAudience" class="field" data-audience '+(!audienceReady||busy?'disabled':'')+'><option value="">All approved members</option>'+groupList.map(g=>'<option value="'+esc(g.id)+'" '+(selectedGroup===g.id?'selected':'')+'>'+esc(g.name)+'</option>').join("")+'</select>'+action("data-notify","bell","Send app notification","Inbox and phone alerts for selected members",busy||!audienceReady)+'</div><div class="nursery-invite-external"><p class="section-note">Share outside the app</p>'+action("data-text","text","Send text message","Choose recipients in your messaging app",busy)+action("data-copy","copy","Copy invitation","Copy message and signup link",busy)+'</div></div>':"")+
  (message?'<p class="nursery-invite-feedback section-note" role="status">'+esc(message)+'</p>':"")+'</section>';
 }
 function draw(){
  if(disposed)return;
  const slots=data.slots||{},dates=monthSundays(month),published=data.published===true;
  const legacy=Object.entries(slots).filter(([id])=>!monthlySlots(month).includes(id));
  const filled=dates.reduce((n,d)=>n+kindsFor(d).filter(([k])=>slots[slotKey(d,k)]?.uid).length,0);
  root.innerHTML='<section class="card nursery-card"><div class="nursery-month-nav"><button type="button" data-month="-1" aria-label="Previous month">‹</button><h2>'+esc(title())+'</h2><button type="button" data-month="1" aria-label="Next month">›</button></div>'+(admin?'<button type="button" class="nursery-next" data-next>Plan next month</button>':"")+'<p class="section-note">'+(loaded?(published?filled+' of '+monthlySlots(month).length+' spots filled':admin?"Draft · not open for signup":"Signups are not open for this month."):"Loading schedule…")+'</p>'+(message&&!(admin&&loaded)?'<p class="section-note" role="status">'+esc(message)+'</p>':"")+
  (loaded&&(published||admin)?dates.map(date=>'<div class="nursery-date"><h3>'+esc(new Date(date+"T12:00:00Z").toLocaleDateString("en-US",{weekday:"long",month:"short",day:"numeric",timeZone:"UTC"}))+'</h3>'+kindsFor(date).map(([kind,label])=>{const id=slotKey(date,kind),p=slots[id],mine=p?.uid===user.uid,past=date<today();return '<div class="nursery-slot"><div><strong>'+label+'</strong><small>'+esc(p?.name||"Open spot")+'</small></div><div class="nursery-slot-actions">'+(p?.uid?'<span class="nursery-filled">Filled</span>':"")+(published&&!past&&(!p?.uid||mine)?'<button type="button" data-slot="'+esc(id)+'" data-action="'+(mine?"cancel":"join")+'" '+(busy?"disabled":"")+'>'+(mine?"Cancel":"Sign up")+'</button>':"")+(admin?'<button type="button" data-manage="'+esc(id)+'" aria-expanded="'+(expanded===id)+'">Manage</button>':"")+'</div></div>'+(admin&&expanded===id?'<div class="nursery-manage"><select class="field" data-assignee="'+esc(id)+'">'+opts(p?.uid)+'</select><button type="button" data-assign="'+esc(id)+'" '+(busy?"disabled":"")+'>Assign</button>'+(p?.uid?'<button type="button" data-clear="'+esc(id)+'" '+(busy?"disabled":"")+'>Clear</button>':"")+'</div>':"");}).join("")+'</div>').join(""):"")+
  (admin&&legacy.length?'<details><summary>Previous extra Children’s Church assignments</summary>'+legacy.map(([id,p])=>'<p>'+esc(id.slice(0,10))+' · '+esc(p.name)+'</p>').join("")+'</details>':"")+
  (admin&&loaded?invitationPanel(published):"")+'</section>';
 }
 function watch(){stop();const token=++generation;loaded=false;data={};expanded="";message="";draw();stop=onSnapshot(ref(),s=>{if(disposed||token!==generation)return;data=s.data()||{};loaded=true;draw();},()=>{if(token!==generation)return;message="Unable to load monthly schedule.";draw();});}
 async function run(fn){if(busy)return;busy=true;message="";draw();try{await fn();}catch(e){message=e.message||"Could not complete action.";}finally{busy=false;draw();}}
 const change=e=>{if(e.target.hasAttribute("data-audience"))selectedGroup=e.target.value;};
 const click=e=>{const b=e.target.closest("button");if(!b||busy)return;const m=month;
 if(b.dataset.month||b.hasAttribute("data-next")){followingDefault=false;const d=new Date(month+"-01T12:00:00Z");d.setUTCMonth(d.getUTCMonth()+Number(b.dataset.month||0));month=b.hasAttribute("data-next")?upcoming():key(d).slice(0,7);watch();return;}
 if(b.dataset.manage){expanded=expanded===b.dataset.manage?"":b.dataset.manage;draw();return;}
 if(b.hasAttribute("data-copy")){run(async()=>{await navigator.clipboard.writeText(shareText());message="Invitation copied.";});return;}
 if(b.hasAttribute("data-text")){location.href="sms:" + (/iPhone|iPad|iPod/.test(navigator.userAgent)?"&":"?")+"body="+encodeURIComponent(shareText());return;}
 if(admin&&b.hasAttribute("data-notify")&&audienceReady&&data.published){const group=groupList.find(g=>g.id===selectedGroup);if(selectedGroup&&!group){message="Choose an available group.";draw();return;}const recipientIds=group?group.memberIds.filter(id=>members.some(p=>p.id===id)):null;if(group&&!recipientIds.length){message="This group has no approved members.";draw();return;}if(!confirm("Send this month's signup invitation to "+(group?group.name:"all approved members")+"?"))return;run(async()=>{const notice=await addDoc(collection(db,"notifications"),{title:"Nursery & Children’s Church — "+title(),body:shareText(),audience:group?"targeted":"members",...(group?{recipientIds,kind:"general",linkTab:""}:{kind:"serve",linkTab:"serve"}),active:true,createdBy:user.uid,createdAt:serverTimestamp()});try{const r=await sendPhonePush(notice.id);message="Invitation saved to inboxes. Phone alerts: "+r.sent+" accepted, "+r.failed+" failed.";}catch(err){message="Invitation saved to inboxes. Phone alert not confirmed: "+err.message;}});return;}
 if(admin&&b.hasAttribute("data-publish")){const desired=!data.published;if(!desired&&!confirm("Stop accepting new volunteer signups for "+title()+"? Existing assignments will be kept. Members will not be able to cancel their own signups while closed."))return;run(async()=>{await runTransaction(db,async tx=>{const s=await tx.get(ref(m)),v=s.data()||{};tx.set(ref(m),{published:desired,slots:v.slots||{},allowedSlots:[...new Set([...monthlySlots(m),...Object.keys(v.slots||{})])]});});message=desired?"Member signups are open.":"Member signups are closed. Existing assignments were kept.";});return;}
 const id=b.dataset.slot||b.dataset.assign||b.dataset.clear;if(!id||!monthlySlots(m).includes(id))return;
 const assigned=b.dataset.assign?root.querySelector('[data-assignee="'+id+'"]')?.value:"";
 const action=b.dataset.action||(b.dataset.assign?"assign":"clear");
 if((action==="assign"||action==="clear")&&!admin)return;if(action==="assign"&&!assigned){message="Choose a member first.";draw();return;}
 if(action==="cancel"&&!confirm("Cancel your signup for this Sunday?"))return;
 if(action==="clear"&&!confirm("Clear this assignment?"))return;
 run(()=>runTransaction(db,async tx=>{const s=await tx.get(ref(m)),v=s.data()||{},slots={...(v.slots||{})},p=slots[id];if(action==="join"){if(!v.published||id.slice(0,10)<today()||p?.uid)throw Error("This spot is no longer available.");slots[id]={uid:user.uid,name:profile.displayName};}else if(action==="cancel"){if(!v.published||p?.uid!==user.uid||id.slice(0,10)<today())throw Error("This signup cannot be cancelled.");delete slots[id];}else if(action==="assign"){const member=members.find(p=>p.id===assigned);if(!member)throw Error("Member not found.");slots[id]={uid:member.id,name:member.name};}else delete slots[id];tx.set(ref(m),{published:!!v.published,slots,allowedSlots:admin?[...new Set([...monthlySlots(m),...Object.keys(slots)])]:v.allowedSlots,lastChanged:id});}));
 };
 root.addEventListener("click",click);root.addEventListener("change",change);
 if(admin)Promise.all([getDocs(query(collection(db,"users"),where("status","==","approved"))),getDocs(collection(db,"contactGroups"))]).then(([p,g])=>{if(disposed)return;members=p.docs.map(d=>({id:d.id,name:d.data().displayName||d.data().email})).sort((a,b)=>a.name.localeCompare(b.name));groupList=g.docs.map(d=>({id:d.id,...d.data()})).sort((a,b)=>a.name.localeCompare(b.name));audienceReady=true;draw();}).catch(()=>{message="Unable to load members or groups.";draw();});
 const rollover=()=>{if(disposed||busy||!followingDefault||expanded)return;const next=defaultNurseryMonth();if(month!==next){month=next;watch();}};
 const clock=setInterval(rollover,60000);document.addEventListener("visibilitychange",rollover);
 watch();return ()=>{disposed=true;clearInterval(clock);document.removeEventListener("visibilitychange",rollover);stop();root.removeEventListener("click",click);root.removeEventListener("change",change);};
}
