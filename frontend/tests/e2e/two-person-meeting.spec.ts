import {expect,test} from "@playwright/test";

test("host creates an invitation and a guest reaches the same live room",async({browser})=>{
  test.setTimeout(210_000);
  const suffix=crypto.randomUUID().slice(0,8),email=`reliability-${suffix}@example.com`,password=`Reliable-${suffix}-Pass!`;
  const hostContext=await browser.newContext({baseURL:"http://localhost:3000",permissions:["camera","microphone"],extraHTTPHeaders:{Origin:"http://localhost:3000"}}),host=hostContext.request;
  const registration=await host.post("/api/session",{data:{mode:"register",displayName:"Reliability Host",organizationName:`Reliability ${suffix}`,email,password}});expect(registration.ok(),await registration.text()).toBeTruthy();
  const created=await host.post("/api/meetings",{data:{title:`Two person ${suffix}`,description:"Automated reliable meeting loop",agenda:"Connect, reconnect, leave",scheduledStart:new Date(Date.now()+60_000).toISOString(),durationMinutes:30,participantEmails:[],carryActionIds:[]}});
  expect(created.status()).toBe(201);const meeting=await created.json() as {meetingId:string;invitation:{url:string;passcode:string;meetingCode:string}};
  expect(meeting.invitation.url).toContain("/join/");expect(meeting.invitation.passcode).toMatch(/^[A-Z0-9_-]{4}-[A-Z0-9_-]{2}$/);

  const guestContext=await browser.newContext({permissions:["camera","microphone"]});
  const hostPage=await hostContext.newPage(),guestPage=await guestContext.newPage();
  await hostPage.goto(`/meetings/${meeting.meetingId}`);await hostPage.getByRole("checkbox",{name:/consent to transcription/i}).check();await hostPage.getByRole("button",{name:/Join Two person/i}).click();await expect(hostPage.getByText(/Live ·/)).toBeVisible({timeout:30_000});
  await guestPage.goto(meeting.invitation.url);await guestPage.getByLabel(/Meeting passcode/i).fill(meeting.invitation.passcode);await guestPage.getByRole("checkbox",{name:/consent to live transcription/i}).check();await guestPage.getByRole("textbox",{name:/Username/i}).fill("Reliability Guest");await guestPage.getByRole("button",{name:/Ask to join/i}).click();await expect(guestPage.getByText(/host knows you’re here/i)).toBeVisible({timeout:20_000});
  const moderation=await host.get(`/api/meetings/${meeting.meetingId}/moderation`);const pending=(await moderation.json()).pending as Array<{userId:string;guest:boolean}>;const guest=pending.find(item=>item.guest);expect(guest).toBeTruthy();expect((await host.post(`/api/meetings/${meeting.meetingId}/moderation`,{data:{action:"admit",userId:guest!.userId}})).ok()).toBeTruthy();
  await expect(guestPage.getByText(/Live ·/)).toBeVisible({timeout:30_000});await hostPage.getByRole("button",{name:/People/}).last().click();await expect(hostPage.getByText(/2 in the room/)).toBeVisible({timeout:30_000});
  const interruption=guestPage.locator(".reconnect-banner");await guestPage.context().setOffline(true);await expect(interruption).toBeVisible({timeout:55_000});await guestPage.context().setOffline(false);await expect(interruption).toBeHidden({timeout:55_000});
  await guestContext.close();await hostContext.close();
});
