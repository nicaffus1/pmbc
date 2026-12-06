import test from "node:test";
import assert from "node:assert/strict";
import {prayerAction} from "./prayer-notices.js";
import {noticeRoute} from "../church-workflows.js";
import {prayerAdministrator} from "../prayer-config.js";

const DATABASE = "https://firestore.googleapis.com/v1/projects/test/databases/(default)/documents";
const field = stringValue => ({stringValue});
const user = (id, status, role, pagePermissions=[]) => ({
  name:"users/"+id, status, role, pagePermissions, fields:{displayName:field(id)}
});
const admin = user("Church Admin","approved","admin");
const editor = user("Prayer Admin","approved","member",["prayer"]);
const member = user("Church Member","approved","member");
const pending = user("Pending Admin","pending","admin");
const prayerId = "00f254bd-b43a-416c-a89c-3c2e4cb672b3";
const prayerInput = {prayerId,subjectName:"Private Name",text:"Private prayer text",visibility:"leadership",category:"Other"};

const api = record => ({
  DATABASE,plainProfile:user=>user,queryDocs:async()=>[admin,editor,member,pending],
  optionalDoc:async()=>record
});

test("submission pairs a dated prayer with a private, role-scoped inbox notice and push job", async t => {
  let writes;
  t.mock.method(globalThis,"fetch",async (_url,request)=>{
    ({writes}=JSON.parse(request.body));
    return new Response(null,{status:200});
  });
  await prayerAction("/prayer-request",prayerInput,"member",member,"token",api());
  assert.equal(writes.length,3);
  const [prayer,notice,job]=writes.map(write=>write.update.fields);
  assert.match(prayer.beginDate.stringValue,/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/);
  assert.equal(prayer.authorId.stringValue,"member");
  assert.equal(prayer.createdAt.timestampValue,prayer.updatedAt.timestampValue);
  assert.deepEqual(notice.recipientIds.arrayValue.values,[field("Church Admin"),field("Prayer Admin")]);
  assert.doesNotMatch(JSON.stringify(notice),/Private Name|Private prayer text/);
  assert.equal(notice.linkRoute.stringValue,"prayer");
  assert.equal(job.type.stringValue,"prayerRequest");
});

test("church-wide notices require an authorized administrator and an active member-visible request", async t => {
  const active = {name:"prayers/"+prayerId,updateTime:"2026-12-06T12:00:00Z",
    fields:{visibility:field("members"),status:field("active")}};
  const send = (profile,record) => prayerAction("/prayer-notify",{prayerId},"sender",profile,"token",api(record));
  const fetch = t.mock.method(globalThis,"fetch",async (_url,request) => {
    const [update,notice,job]=JSON.parse(request.body).writes;
    assert.equal(update.currentDocument.updateTime,active.updateTime);
    assert.deepEqual(update.updateMask.fieldPaths,["memberNoticeSentAt"]);
    assert.equal(notice.update.fields.audience.stringValue,"members");
    assert.equal(noticeRoute({linkRoute:notice.update.fields.linkRoute.stringValue}),"prayer?request="+prayerId);
    assert.equal(job.update.fields.type.stringValue,"prayerMembers");
    return new Response(null,{status:200});
  });
  assert.equal(prayerAdministrator(admin),"Church Administrator");
  assert.equal(prayerAdministrator(editor),"Prayer Administrator");
  await assert.rejects(send(member,active),{status:403});
  await assert.rejects(send(editor,{...active,fields:{...active.fields,visibility:field("leadership")}}),{status:409});
  await assert.rejects(send(admin,{...active,fields:{...active.fields,status:field("answered")}}),{status:409});
  await send(editor,active);
  assert.deepEqual(await send(admin,{...active,fields:{...active.fields,memberNoticeSentAt:{timestampValue:active.updateTime}}}),{alreadySent:true});
  assert.equal(fetch.mock.callCount(),1);
});
