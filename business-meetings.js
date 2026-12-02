import {validMonth} from "./church-workflows.js";
import {db} from "./firebase.js";
import {doc,onSnapshot,setDoc,serverTimestamp} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
const esc=x=>String(x??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const categories=[["benevolence","Benevolence"],["oldBusiness","Old Business"],["newBusiness","New Business"]];
const combined=d=>categories.map(([id,label])=>d[id]?label+"\n"+d[id]:"").filter(Boolean).join("\n\n");
let root=null,stop=()=>{},generation=0;
export function unmountBusinessMeetings(){generation++;stop();stop=()=>{};root=null;}
export function mountBusinessMeetings(target,user,profile){
 unmountBusinessMeetings();root=target;if(!target)return;
 if(!user||profile?.status!=="approved"){target.innerHTML='<h1>Business Meetings</h1><p class="notice">Approved church members only.</p>';return;}
 const admin=profile.role==="admin", token=generation;
 const parts=new Intl.DateTimeFormat("en-US",{timeZone:"America/Chicago",year:"numeric",month:"numeric",day:"numeric"}).formatToParts(new Date());
 let month=new Date(Date.UTC(Number(parts.find(p=>p.type==="year").value),Number(parts.find(p=>p.type==="month").value)-1,1,12));
 if(Number(parts.find(p=>p.type==="day").value)>1+(7-month.getUTCDay())%7)month.setUTCMonth(month.getUTCMonth()+1);
 const requested=new URLSearchParams(location.hash.split("?")[1]||"").get("month");if(validMonth(requested))month=new Date(requested+"-01T12:00:00Z");
 let data={},loaded=false,busy=false,dirty=false,message="";
 const key=()=>month.toISOString().slice(0,7);
 const meeting=()=>{const d=new Date(month);d.setUTCDate(1+(7-d.getUTCDay())%7);return d.toLocaleDateString("en-US",{timeZone:"UTC",weekday:"long",month:"long",day:"numeric",year:"numeric"});};
 function draw(){
  if(token!==generation)return;
  const pre=data.discussionNotes??["preBenevolence","preMaintenance","preFinances","preMinistries","preOldBusiness","preNewBusiness","preOther"].map(k=>data[k]||"").filter(Boolean).join("\n\n");
  const note=v=>v?esc(v):'<span class="muted">No notes posted yet.</span>';
  target.innerHTML='<h1>Business Meetings</h1><p class="muted">Members only · First Sunday of each month</p><section class="card meeting-card"><div class="meeting-nav"><button type="button" data-month="-1" aria-label="Previous month">‹</button><strong>'+esc(meeting())+'</strong><button type="button" data-month="1" aria-label="Next month">›</button></div>'+(message?'<p class="notice" role="status">'+esc(message)+'</p>':"")+(!loaded?'<p class="muted">Loading meeting…</p>':'<h2>Business Meeting</h2>'+categories.map(([id,label])=>'<details class="meeting-category"><summary><strong>'+label+'</strong><span class="muted">'+(data[id]?'View notes':'No notes')+'</span></summary><div class="meeting-notes">'+note(data[id])+'</div></details>').join("")+(admin?'<details class="meeting-editor"><summary>Edit business meeting notes</summary><form class="stack" data-kind="regular">'+categories.map(([id,label])=>'<label>'+label+'<textarea class="field" name="'+id+'" rows="4" maxlength="12000">'+esc(data[id]||"")+'</textarea></label>').join("")+'<button class="button" type="submit">Save business meeting</button><p role="status" class="section-note"></p></form></details>':""))+'</section>'+
  (loaded?'<section class="card"><h2>Pre-Business Notes</h2><p class="muted">Items to discuss at this meeting, including benevolence and new business.</p>'+(admin?'<form class="stack" data-kind="pre"><label for="meetingDiscussion">Discussion notes</label><textarea class="field" id="meetingDiscussion" name="discussionNotes" rows="8" maxlength="12000" placeholder="Enter items to discuss…">'+esc(pre)+'</textarea><p class="section-note">Visible to all approved members. Avoid confidential personal details.</p><button class="button" type="submit">Save pre-business notes</button><p role="status" class="section-note"></p></form>':'<div class="meeting-notes">'+note(pre)+'</div>')+'</section>':"");
  target.querySelectorAll("[data-month]").forEach(b=>b.onclick=()=>{if(busy)return;if(dirty&&!confirm("Discard unsaved notes?"))return;month.setUTCMonth(month.getUTCMonth()+Number(b.dataset.month));watch();});
  for(const form of target.querySelectorAll("form")){
   form.addEventListener("input",()=>dirty=true);
   form.onsubmit=async e=>{
    e.preventDefault();if(busy||!admin)return;
    const current=key(),kind=form.dataset.kind,status=form.querySelector("[role=status]");
    const payload=kind==="pre"?{discussionNotes:form.elements.namedItem("discussionNotes").value.trim()}:Object.fromEntries(categories.map(([id])=>[id,form.elements.namedItem(id).value.trim()]));
    const drafts=Array.from(target.querySelectorAll("textarea"),el=>[el.name,el.value]);
    busy=true;target.querySelectorAll("button").forEach(b=>b.disabled=true);status.textContent="Saving…";
    try{
     const base=Object.fromEntries(categories.map(([id])=>[id,data[id]||""]));
     await setDoc(doc(db,"businessMeetings",current),{...base,...payload,updatedAt:serverTimestamp()},{merge:true});
     if(token!==generation||current!==key())return;
     data={...data,...base,...payload};message=kind==="pre"?"Pre-business notes saved.":"Business meeting saved.";dirty=false;busy=false;draw();
     for(const [name,value] of drafts){if(Object.hasOwn(payload,name))continue;const el=target.querySelector('textarea[name="'+name+'"]');if(el&&el.value!==value){el.value=value;dirty=true;}}
    }catch(err){if(token!==generation||current!==key())return;busy=false;status.textContent="Unable to save: "+(err.code||"network error");target.querySelectorAll("button").forEach(b=>b.disabled=false);}
   };
  }
 }
 function watch(){stop();data={};loaded=false;dirty=false;message="";draw();const current=key();stop=onSnapshot(doc(db,"businessMeetings",current),snap=>{if(token!==generation||current!==key())return;data=snap.data()||{};loaded=true;if(!busy&&!dirty)draw();},()=>{if(token!==generation||current!==key())return;message="Unable to load meeting notes.";draw();});}
 watch();
}
