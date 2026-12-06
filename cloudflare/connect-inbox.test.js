import {readFileSync} from "node:fs";
import {test} from "node:test";
import assert from "node:assert/strict";
import {chromium} from "playwright";

const source=readFileSync(new URL("../connect.js",import.meta.url),"utf8")
  .replace(/^import [\s\S]*? from "[^"]+";\n/gm,"")
  .replace("export function mountConnect","function mountConnect");
const css=readFileSync(new URL("../features.css",import.meta.url),"utf8");
const mocks=`
  const db={}, PUSH_SENDER_URL="https://mock.invalid";
  const fixtureTime={toMillis:()=>1000,toDate:()=>new Date(1000)};
  const record=(id,data)=>({id,data:()=>data});
  const inboxActivity={members:["alice","viewer"],lastSender:"alice",lastAt:fixtureTime,lastMessageId:"latest"};
  const snapshot=docs=>({docs,size:docs.length,forEach:fn=>docs.forEach(fn)});
  const collection=(parent,...parts)=>[...(parent.path||[]),...parts].join("/");
  let next=0;
  const doc=(parent,...parts)=>({path:[...(parent.path||(typeof parent==="string"?[parent]:[])),...(parts.length?parts:["generated"+ ++next])]});
  const query=ref=>ref, where=()=>null, orderBy=()=>null, limit=()=>null;
  const getDoc=async()=>record("latest",{sender:"alice",text:"See you Sunday",sentAt:fixtureTime});
  const onSnapshot=(ref,fn)=>{
    queueMicrotask(()=>{
      if(ref==="connectDirect")fn(snapshot([record("alice~viewer",inboxActivity)]));
      else if(typeof ref==="string")fn(snapshot([]));
      else fn(record(ref.path.at(-1),undefined));
    });
    return ()=>{};
  };
  const fetch=async()=>({ok:true,json:async()=>({
    members:[{id:"viewer",name:"Viewer"},{id:"alice",name:"Alice Baker"},{id:"bob",name:"Bob Clark"}],
    groups:[{id:"choir",name:"Choir"}]
  })});
  const serverTimestamp=()=>fixtureTime, setDoc=async()=>{};
  const delivered=[];
  let failBob=true;
  const writeBatch=()=>{
    const writes=[];
    return {set:(ref,data)=>writes.push({ref,data}),commit:async()=>{
      const [meta,message]=writes;
      const other=meta.data.members?.find(id=>id!=="viewer");
      if(other==="bob"&&failBob){failBob=false;throw Error("Offline");}
      delivered.push({other,kind:message.data.kind,text:message.data.text});
    }};
  };
`;

test("phone inbox supports search, group chat, and private copies with targeted retry",async()=>{
  const browser=await chromium.launch({headless:true});
  try {
    const page=await browser.newPage({viewport:{width:375,height:812},isMobile:true,hasTouch:true});
    page.setDefaultTimeout(8000);
    page.on("pageerror",error=>console.error(error));
    await page.setContent('<meta name="viewport" content="width=device-width, initial-scale=1"><div id="root" class="connect-messaging"></div>');
    await page.addStyleTag({content:css});
    await page.addScriptTag({content:mocks+source+'\nmountConnect(document.querySelector("#root"),{uid:"viewer",getIdToken:async()=>""},{status:"approved"});'});
    await page.getByText("See you Sunday").waitFor();
    await page.getByRole("button",{name:"Search conversations"}).click();
    await page.getByRole("searchbox",{name:"Search conversations"}).fill("does not exist");
    await page.getByText("No matching conversations.").waitFor();
    await page.getByRole("button",{name:"Search conversations"}).click();
    await page.getByRole("button",{name:"New message"}).click();
    await page.getByRole("button",{name:/Conversation Message one person/}).click();
    await page.getByRole("button",{name:"Choir"}).click();
    await page.getByRole("heading",{name:"Choir"}).waitFor();
    await page.getByRole("button",{name:"‹ Inbox"}).click();
    await page.getByRole("button",{name:"New message"}).click();
    await page.getByRole("button",{name:/Announcement Send to/}).click();
    const recipients=page.getByRole("dialog");
    await recipients.getByRole("button",{name:"Alice Baker",exact:true}).click();
    await recipients.getByRole("button",{name:"Bob Clark",exact:true}).click();
    await page.getByRole("button",{name:"Next"}).click();
    await page.getByRole("textbox",{name:"Message"}).fill("Church supper at 6.");
    await page.getByRole("button",{name:"Send announcement"}).click();
    await page.getByText("1 sent. 1 could not be reached.",{exact:false}).waitFor();
    await page.getByRole("button",{name:"Retry remaining"}).click();
    await page.getByText("Announcement sent.",{exact:true}).waitFor();
    assert.deepEqual(await page.evaluate(()=>delivered),[
      {other:"alice",kind:"announcement",text:"Church supper at 6."},
      {other:"bob",kind:"announcement",text:"Church supper at 6."}
    ]);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  } finally {
    await browser.close();
  }
});
