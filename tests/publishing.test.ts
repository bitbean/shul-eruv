import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { Firestore } from "@google-cloud/firestore";
import { publicationDates } from "../server/publicationDates.ts";
import { currentMap, execute, googleEmail, publicMap } from "../server/map.ts";

const json = JSON.stringify(JSON.parse(readFileSync(new URL("../src/eruvConfig.json", import.meta.url), "utf8")));
const owner = "owner@example.org";
const editor = "editor@example.org";
const publish = {action:"publish", base:1, json};

function setup() {
  const data = new Map<string,any>([
    ["users/"+owner, {role:"admin",owner:true}],
    ["users/"+editor, {role:"editor"}],
    ["maps/current", {version:1,json}],
  ]);
  const tx = {
    get: (path:string) => ({ get: (k:string) => data.get(path)?.[k], data: () => data.get(path) }),
    create: (path:string,v:unknown) => { assert(!data.has(path));data.set(path,v); },
    set: (path:string,v:unknown) => data.set(path,v),
    delete: (path:string) => data.delete(path),
  };
  const db = {
    doc:(path:string)=>path,
    collection:(name:string)=>({doc:(id:string)=>name+"/"+id}),
    runTransaction:(fn:Function)=>fn(tx),
  } as unknown as Firestore;
  return { data, run:(actor:string,input:unknown) => execute(db,actor,input) };
}

test("only verified Google identities can match the allowlist", () => {
  const token = {email:owner.toUpperCase(),email_verified:true,firebase:{sign_in_provider:"google.com"}};
  assert.equal(googleEmail(token),owner);
  assert.throws(()=>googleEmail({...token,email_verified:false}));
  assert.throws(()=>googleEmail({...token,firebase:{sign_in_provider:"password"}}));
});

test("public responses exclude access records and revision metadata", () => {
  const result = publicMap({json,version:1,author:owner});
  assert.deepEqual(Object.keys(result),["version","config"]);
  assert.throws(()=> publicMap(undefined));
});

test("only admins can view, add or rename private shuls", async () => {
  const {run, data} = setup();
  const first = {name: "First", position: [40, -74]};
  const item = {name: "New shul", position: [40.15, -74.1]};
  data.set("private/shulNames", {items: [first]});
  const read = {action: "shuls"};
  const add = {action: "addShul", ...item};
  const name = "בית מדרש\nלדוגמה";
  const edit = {action: "renameShul", previous: item.name, position: item.position, name};
  for (const actor of [editor, "visitor@example.org"]) {
    for (const command of [read, add, edit]) await assert.rejects(run(actor, command), {status: 403});
  }
  assert.deepEqual(await run(owner, read), {items: [first]});
  for (const command of [add, edit]) {
    await assert.rejects(run(owner, {...command, position: [95, -74]}), {status: 400});
    for (const invalid of ["  ", "a\nb\nc", "a".repeat(121)]) {
      await assert.rejects(run(owner, {...command, name: invalid}), {status: 400});
    }
  }
  await assert.rejects(run(owner, edit), {status: 409});
  assert.deepEqual(await run(owner, add), {item});
  await assert.rejects(run(owner, add), {status: 409});
  assert.deepEqual(await run(owner, edit), {name});
  await assert.rejects(run(owner, {...edit, name: "Stale edit"}), {status: 409});
  assert.deepEqual(await run(owner, read), {items: [first, {...item, name}]});
  assert.deepEqual(data.get("maps/current"), {version: 1, json});
  assert.equal(data.has("versions/2"), false);
  assert.equal(JSON.stringify(publicMap(data.get("maps/current"))).includes(name), false);
});

test("an admin can move a private shul without overwriting another pin or a newer edit", async () => {
  const {run, data} = setup();
  const first = {name: "First", position: [40, -74]};
  const second = {name: "Second", position: [40.15, -74.1]};
  data.set("private/shulNames", {items: [first, second]});
  const move = {action: "moveShul", ...second, previous: second.name, to: [40.14, -74.12]};
  await assert.rejects(run(editor, move), {status: 403});
  await assert.rejects(run(owner, {...move, to: [91, -74]}), {status: 400});
  await assert.rejects(run(owner, {...move, to: first.position}), {status: 409});
  await assert.rejects(run(owner, {...move, previous: "Old name"}), {status: 409});
  const moved = {...second, position: move.to};
  assert.deepEqual(await run(owner, move), moved);
  await assert.rejects(run(owner, {...move, to: [40.2, -74]}), {status: 409});
  assert.deepEqual(await run(owner, {action: "shuls"}), {items: [first, moved]});
  assert.deepEqual(data.get("maps/current"), {version: 1, json});
});

test("missing or invalid private data cannot be overwritten by adding a shul", async () => {
  const {run, data} = setup();
  const add = {action:"addShul", name:"Test", position:[40, -74]};
  await assert.rejects(run(owner, add), {status:503});
  data.set("private/shulNames", {items: [{name:"Test", position:[91, -74]}]});
  await assert.rejects(run(owner, add), {status:503});
});

test("only admins can manage access, and removal takes effect on the next save", async () => {
  const {run}=setup();
  const action={action:"setRole",email:editor,role:null};
  for (const input of [action,{action:"users"}]) await assert.rejects(run(editor,input),{status:403});
  await assert.rejects(run(owner,{...action,email:owner}),{status:403});
  await run(owner,action);
  for (const input of [publish,{action:"history"},{action:"access"}]) await assert.rejects(run(editor,input),{status:403});
  await run(owner,{...action,email:editor.toUpperCase(),role:"admin"});
  await assert.rejects(run(editor,{...action,email:owner}),{status:403});
  assert.deepEqual(await run(editor,{action:"access"}),{email:editor,role:"admin"});
});

test("publishing validates data, preserves authorship and rejects stale edits", async () => {
  const {run,data}=setup();
  await assert.rejects(run(editor,{...publish,json:"{}"}),{status:400});
  assert.equal(data.get("maps/current").version,1);
  const result = await run(editor, {...publish, dates: {english: "fake", hebrew: "fake"}});
  const dates = publicationDates(new Date(data.get("versions/2").publishedAt));
  assert.deepEqual(result, {version:2, dates});
  assert.deepEqual(data.get("maps/current").dates, dates);
  assert.deepEqual(data.get("versions/2").dates, dates);
  assert.deepEqual(publicMap(data.get("maps/current")), {version:2, config:JSON.parse(json), dates});
  await assert.rejects(run(owner,publish),{status:409});
  assert.equal(data.get("versions/2").author,editor);
  assert.deepEqual(await run(owner,{action:"version",version:2}),publicMap(data.get("maps/current")));
});

test("Jackson sunset changes the Hebrew date before local midnight, including at Rosh Hashanah", () => {
  const dates = (time: string) => publicationDates(new Date(time));
  assert.deepEqual(dates("2026-09-11T22:30Z"), {english: "September 11, 2026", hebrew: "כ״ט אלול תשפ״ו"});
  assert.deepEqual(dates("2026-09-11T23:30Z"), {english: "September 11, 2026", hebrew: "א׳ תשרי תשפ״ז"});
  assert.deepEqual(dates("2026-09-12T01:00Z"), dates("2026-09-11T23:30Z"));
  assert.deepEqual(dates("2026-09-12T04:00Z"), {english: "September 12, 2026", hebrew: "א׳ תשרי תשפ״ז"});
  assert.deepEqual(dates("2026-12-21T21:00Z"), {english: "December 21, 2026", hebrew: "י״א טבת תשפ״ז"});
  assert.deepEqual(dates("2026-12-21T22:00Z"), {english: "December 21, 2026", hebrew: "י״ב טבת תשפ״ז"});
});

test("legacy map uses its own revision timestamp without exposing author or guessing today's date", async () => {
  const revision = {version:1, json, author:owner, publishedAt:"2026-09-12T01:00:00Z"};
  const db = {doc: (path:string) => ({get: async () => {
    if (path === "maps/current") return {data: () => ({version:1,json})};
    assert.equal(path, "versions/1");
    return {get: (key: keyof typeof revision) => revision[key]};
  }})} as unknown as Firestore;
  assert.deepEqual(await currentMap(db), publicMap(revision));
  assert.deepEqual(publicMap(revision).dates, {english: "September 11, 2026", hebrew: "א׳ תשרי תשפ״ז"});
});
