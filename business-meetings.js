import {db} from "./firebase.js";
import {doc,onSnapshot,setDoc,serverTimestamp} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
const esc=x=>String(x??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const categories=[["benevolence","Benevolence"],["oldBusiness","Old Business"],["newBusiness","New Business"]];
const preCategories=[["preBenevolence","Benevolence"],["preMaintenance","Maintenance"],["preFinances","Finances"],["preMinistries","Ministries & Missions"],["preOldBusiness","Old Business"],["preNewBusiness","New Business"],["preOther","Other Discussion"]];
let root=null,stop=()=>{},generation=0;
export function unmountBusinessMeetings(){generation++;stop();stop=()=>{};root=null;}
export function mountBusinessMeetings(target,user,profile){
 unmountBusinessMeetings();root=target;if(!target)return;
 if(!user||profile?.status!=="approved"){target.innerHTML='<h1>Business Meetings</h1><p class="notice">Approved church members only.</p>';return;}
 const admin=profile.role==="admin", token=generation;
 const parts=new Intl.DateTimeFormat("en-US",{timeZone:"America/Chicago",year:"numeric",month:"numeric",day:"numeric"}).formatToParts(new Date());
 const part=t=>Number(parts.find(p=>p.type===t).value);
 let month=new Date(Date.UTC(part("year"),part("month")-1,1,12));
 const firstSunday=d=>1+(7-d.getUTCDay())%7;
 if(part("day")>firstSunday(month))month.setUTCMonth(month.getUTCMonth()+1);
 let data={},loaded=false,busy=false,dirty=false,message="",failed=false,openNotes=new Set(),openEditors=new Set();
 const key=()=>month.toISOString().slice(0,7);
 const meeting=()=>{const d=new Date(month);d.setUTCDate(firstSunday(d));return d.toLocaleDateString("en-US",{timeZone:"UTC",weekday:"long",month:"long",day:"numeric",year:"numeric"});};
 function rememberOpen(){
  openNotes=new Set(Array.from(target.querySelectorAll("details[data-note][open]"),d=>d.dataset.note));
  openEditors=new Set(Array.from(target.querySelectorAll("details[data-editor][open]"),d=>d.dataset.editor));
 }
 function section(id,title,description,list){
  const posted=list.filter(([k])=>String(data[k]||"").trim());
  return '<section class="meeting-section"><h2>'+title+'</h2><p class="muted">'+description+'</p>'+
  list.map(([k,label])=>'<details class="meeting-category" data-note="'+k+'" '+(openNotes.has(k)?"open":"")+'><summary><strong>'+label+'</strong><span class="muted">'+(data[k]?'View notes':'No notes')+'</span></summary><div class="meeting-notes">'+(data[k]?esc(data[k]):'<span class="muted">Nothing posted yet.</span>')+'</div></details>').join("")+
  (admin?'<details class="meeting-editor" data-editor="'+id+'" '+(openEditors.has(id)?"open":"")+'><summary>Edit '+(id==="pre"?"pre-business discussion":"business meeting notes")+'</summary><form class="stack" data-meeting-form="'+id+'">'+list.map(([k,label])=>'<label>'+label+'<textarea class="field" name="'+k+'" rows="4" maxlength="12000" placeholder="Enter discussion notes…">'+esc(data[k]||"")+'</textarea></label>').join("")+'<p class="section-note">Saved notes are visible to all approved members. Avoid confidential personal, financial account or benevolence details.</p><button type="submit" class="button" '+(busy?"disabled":"")+'>Save '+(id==="pre"?"pre-business notes":"meeting notes")+'</button><p role="status" class="section-note"></p></form></details>':"")+'</section>';
 }
 function draw(){
  if(token!==generation)return;
  target.innerHTML='<h1>Business Meetings</h1><p class="muted">Members only · First Sunday of each month</p><section class="card meeting-card"><div class="meeting-nav"><button type="button" data-month="-1" aria-label="Previous month" '+(busy?"disabled":"")+'>‹</button><strong>'+esc(meeting())+'</strong><button type="button" data-month="1" aria-label="Next month" '+(busy?"disabled":"")+'>›</button></div>'+(message?'<p class="'+(failed?"error":"notice")+'" role="status">'+esc(message)+'</p>':"")+(!loaded?(failed?'<button type="button" class="button outline" id="retryMeeting">Retry</button>':'<p class="muted">Loading meeting…</p>'):section("pre","Pre-Business Meeting","Discussion and proposed items for this business meeting.",preCategories)+section("regular","Business Meeting","Regular meeting notes and decisions.",categories))+'</section>';
  target.querySelector("#retryMeeting")?.addEventListener("click",watch);
  target.querySelectorAll("[data-month]").forEach(b=>b.onclick=()=>{if(busy)return;if(dirty&&!confirm("Discard unsaved meeting edits?"))return;month.setUTCMonth(month.getUTCMonth()+Number(b.dataset.month));watch();});
  for(const form of target.querySelectorAll("form[data-meeting-form]")){
   form.addEventListener("input",()=>{dirty=true;});
   form.onsubmit=async e=>{
    e.preventDefault();if(busy||!admin)return;
    const list=form.dataset.meetingForm==="pre"?preCategories:categories;
    const payload={};for(const [id] of list)payload[id]=form.elements.namedItem(id).value.trim();
    // Preserve regular notes on existing documents; provide required base fields on new documents.
    const current=key(),drafts=Array.from(target.querySelectorAll("textarea"),el=>[el.name,el.value]);
    rememberOpen();busy=true;const buttons=target.querySelectorAll("button");buttons.forEach(b=>b.disabled=true);
    const status=form.querySelector("[role=status]");status.textContent="Saving…";
    try{
     const base=Object.fromEntries(categories.map(([k])=>[k,String(data[k]||"")]));
     await setDoc(doc(db,"businessMeetings",current),{...base,...payload,updatedAt:serverTimestamp()},{merge:true});
     if(token!==generation||current!==key())return;
     data={...data,...base,...payload};message=form.dataset.meetingForm==="pre"?"Pre-business notes saved.":"Business meeting notes saved.";failed=false;busy=false;dirty=false;draw();
     for(const [name,value] of drafts){if(Object.hasOwn(payload,name))continue;const el=target.querySelector('textarea[name="'+name+'"]');if(el&&el.value!==value){el.value=value;dirty=true;}}
    }catch(err){if(token!==generation||current!==key())return;busy=false;status.textContent="Unable to save: "+(err.code||"network error");buttons.forEach(b=>b.disabled=false);}
   };
  }
 }
 function watch(){stop();data={};loaded=false;busy=false;dirty=false;failed=false;message="";openNotes.clear();openEditors.clear();draw();const current=key();stop=onSnapshot(doc(db,"businessMeetings",current),snap=>{if(token!==generation||current!==key())return;data=snap.data()||{};loaded=true;failed=false;if(!busy&&!dirty){rememberOpen();draw();}},()=>{if(token!==generation||current!==key())return;failed=true;message="Unable to load meeting notes.";if(!dirty&&!busy)draw();});}
 watch();
}
