import {central} from "../automation-config.js";
import {prayerAdministrator, prayerCategories} from "../prayer-config.js";
import {queuedNoticeWrites} from "./automations.js";

const textField = value => ({stringValue:value});
const timestampField = now => ({timestampValue:now.toISOString()});
const requestError = (status, message) => Object.assign(new Error(message), {status});

export async function prayerAction(path, input, uid, profile, access, api) {
  const {DATABASE, queryDocs, optionalDoc, plainProfile} = api;
  const id = input.prayerId;
  if (typeof id !== "string" || !/^[A-Za-z0-9_-]{10,80}$/.test(id)) {
    throw requestError(400, "Invalid prayer request.");
  }
  const root = DATABASE.split("/v1/")[1];
  const docName = path => root + "/" + path;
  const prayerPath = "prayers/" + id;
  const now = new Date();
  const creating = path === "/prayer-request";
  const field = (doc, key) => doc?.fields?.[key]?.stringValue;
  const route = "prayer?request=" + id;
  let writes;

  if (creating) {
    const subjectName = typeof input.subjectName === "string" ? input.subjectName.trim() : "";
    const text = typeof input.text === "string" ? input.text.trim() : "";
    const {category, visibility} = input;
    if (subjectName.length < 2 || subjectName.length > 80 || text.length < 3 || text.length > 2000
        || !prayerCategories.includes(category) || !["members","leadership"].includes(visibility)) {
      throw requestError(400, "Check the prayer name, request, category and audience.");
    }
    const authorName = field(profile, "displayName");
    if (!authorName || authorName.length < 2 || authorName.length > 80) {
      throw requestError(400, "Add a valid display name to your account before posting.");
    }
    const users = await queryDocs(access, {
      from:[{collectionId:"users"}],
      where:{fieldFilter:{field:{fieldPath:"status"},op:"EQUAL",value:textField("approved")}}
    });
    const recipientIds = users.filter(user => prayerAdministrator(plainProfile(user)))
      .map(user => user.name.split("/").at(-1));
    const fields = Object.fromEntries(Object.entries({
      subjectName,text,category,visibility,authorId:uid,authorName,
      beginDate:central(now).date,status:"active",answeredDate:"",answerText:""
    }).map(([key,value])=>[key,textField(value)]));
    writes = [{
      update:{name:docName(prayerPath),fields:{...fields,createdAt:timestampField(now),updatedAt:timestampField(now)}},
      currentDocument:{exists:false}
    }];
    if (recipientIds.length) {
      writes.push(...queuedNoticeWrites(docName, "auto-prayer-request-"+id, {
        title:"New prayer request",
        body:visibility === "members"
          ? "A new prayer request was added. Open Prayer to review it."
          : "A leadership-only prayer request was submitted. Church Administrators can review it in Prayer.",
        audience:"prayer-review",recipientIds,kind:"prayer",linkTab:"prayer",
        linkRoute:visibility === "members" ? route : "prayer",active:true,createdBy:"system"
      }, "prayerRequest", now));
    }
  } else {
    if (!prayerAdministrator(plainProfile(profile))) {
      throw requestError(403, "Prayer Administrator permission is required.");
    }
    const prayer = await optionalDoc(access, prayerPath);
    if (field(prayer,"visibility") !== "members" || field(prayer,"status") !== "active") {
      throw requestError(409, "Only active requests visible to members can be shared.");
    }
    if (prayer.fields.memberNoticeSentAt) return {alreadySent:true};
    writes = [{
      update:{name:prayer.name,fields:{memberNoticeSentAt:timestampField(now)}},
      updateMask:{fieldPaths:["memberNoticeSentAt"]},
      currentDocument:{updateTime:prayer.updateTime}
    }, ...queuedNoticeWrites(docName, "prayer-members-"+id, {
      title:"Prayer request",
      body:"Please pray with us. Open Prayer to read this request.",
      audience:"members",kind:"prayer",linkTab:"prayer",linkRoute:route,
      active:true,createdBy:"system"
    }, "prayerMembers", now)];
  }

  const result = await fetch(DATABASE+":commit", {
    method:"POST",headers:{Authorization:"Bearer "+access,"content-type":"application/json"},
    body:JSON.stringify({writes})
  });
  if (result.ok) return {prayerId:id};
  const error = await result.json().catch(()=>null);
  if (["ABORTED","ALREADY_EXISTS","FAILED_PRECONDITION"].includes(error?.error?.status)) {
    const current = await optionalDoc(access, prayerPath);
    if (creating && field(current,"authorId") === uid) return {prayerId:id};
    if (!creating && current?.fields?.memberNoticeSentAt) return {alreadySent:true};
    throw requestError(409, "The prayer request changed. Refresh and try again.");
  }
  throw requestError(503, "Prayer could not save right now. Please try again.");
}
