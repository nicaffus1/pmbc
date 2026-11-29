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
 let data={},loaded=false,busy=false,dirty=false,message="";
 const key=()=>month.toISOString().slice(0,7);
 const meeting=()=>{const d=new Date(month);d.setUTCDate(1+(7-d.getUTCDay())%7);return d.toLocaleDateString("en-US",{timeZone:"UTC",weekday:"long",month:"long",day:"numeric",year:"numeric"});};
 function draw(){
  if(token!==generation)return;
  target.innerHTML='<h1>Business Meetings</h1><p class="muted">Members only · First Sunday of each month</p><section class="card meeting-card"><div class="meeting-nav"><button type="button" data-month="-1" aria-label="Previous month" '+(busy?'disabled':'')+'>‹</button><strong>'+esc(meeting())+'</strong><button type="button" data-month="1" aria-label="Next month" '+(busy?'disabled':'')+'>›</button></div>'+(message?'<p class="notice" role="status">'+esc(message)+'</p>':"")+(!loaded?'<p class="muted">Loading meeting…</p>':'<h2>Notes to Discuss</h2><p class="muted">Benevolence, new business and other items for this meeting.</p>'+(admin?'<form class="stack"><label for="meetingDiscussion">Discussion notes</label><textarea class="field" id="meetingDiscussion" name="notes" rows="10" maxlength="12000" placeholder="Enter items to discuss…">'+esc(data.discussionNotes??combined(data))+'</textarea><p class="section-note">Visible to all approved members. Avoid confidential personal details.</p><button type="submit" class="button" '+(busy?'disabled':'')+'>Save notes</button><p class="section-note" role="status"></p></form>':'<div class="meeting-notes">'+(data.discussionNotes??combined(data)?esc(data.discussionNotes??combined(data)):'<span class="muted">No notes posted yet.</span>')+'</div>'))+'</section>';
  target.querySelectorAll("[data-month]").forEach(b=>b.onclick=()=>{if(busy)return;if(dirty&&!confirm("Discard unsaved notes?"))return;month.setUTCMonth(month.getUTCMonth()+Number(b.dataset.month));watch();});
  const form=target.querySelector("form");if(form){form.addEventListener("input",()=>dirty=true);form.onsubmit=async e=>{e.preventDefault();if(busy||!admin)return;const current=key(),notes=form.elements.namedItem("notes").value.trim(),status=form.querySelector("[role=status]");busy=true;target.querySelectorAll("button").forEach(b=>b.disabled=true);status.textContent="Saving…";try{await setDoc(doc(db,"businessMeetings",current),{benevolence:data.benevolence||"",oldBusiness:data.oldBusiness||"",newBusiness:data.newBusiness||"",discussionNotes:notes,updatedAt:serverTimestamp()},{merge:true});if(token!==generation||current!==key())return;data={...data,discussionNotes:notes};message="Meeting notes saved.";dirty=false;busy=false;draw();}catch(err){if(token!==generation||current!==key())return;busy=false;status.textContent="Unable to save: "+(err.code||"network error");target.querySelectorAll("button").forEach(b=>b.disabled=false);}};}
 }
 function watch(){stop();data={};loaded=false;dirty=false;message="";draw();const current=key();stop=onSnapshot(doc(db,"businessMeetings",current),snap=>{if(token!==generation||current!==key())return;data=snap.data()||{};loaded=true;if(!busy&&!dirty)draw();},()=>{if(token!==generation||current!==key())return;message="Unable to load meeting notes.";draw();});}
 watch();
}
