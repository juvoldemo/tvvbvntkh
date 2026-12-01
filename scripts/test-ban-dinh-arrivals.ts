import { chromium } from "playwright";
import { build } from "esbuild";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
async function main() {
  const bundle = await build({ stdin: { contents: `import React from 'react'; import {createRoot} from 'react-dom/client'; import Arrivals from './app/admin-data/BanDinhArrivals'; const root=createRoot(document.getElementById('root')); window.renderArrivals=(rows,active)=>root.render(React.createElement(Arrivals,{active,reports:{rows,totals:{users:rows.length,consultations:0,contracts:0}}}));`, resolveDir: process.cwd() }, jsx: "automatic", bundle: true, write: false, platform: "browser", define: { "process.env.NODE_ENV": '"production"' } });
  const browser=await chromium.launch();
  try {
    const page=await browser.newPage();
    await page.setContent('<div id="root"></div>');
    await page.addScriptTag({content:bundle.outputFiles[0].text});
    await page.addStyleTag({ content: await readFile("app/admin-data/ban-dinh-show.css", "utf8") });
    const row=(code:string)=>({advisorCode:code,advisorName:code,groupName:"Group",revenueTarget:80,starRank:"V\u00e0ng",consultations:0,contracts:0,updatedAt:"2026-12-01T01:00:00Z"});
    const render=(rows:unknown[],active:boolean)=>page.evaluate(({rows,active})=>(window as any).renderArrivals(rows,active),{rows,active});
    await render([row("A")],true);
    await page.locator(".ban-dinh-arrival").waitFor();
    assert.equal(await page.locator(".ban-dinh-arrival-avatar").innerText(), "A");
    assert.match(await page.locator(".ban-dinh-arrival").innerText(),/80/);
    assert.match(await page.locator(".ban-dinh-arrival").innerText(),/2027/);
    await render([row("A"),row("B")],true);
    await page.waitForFunction(()=>document.querySelectorAll(".ban-dinh-arrival").length===2);
    await render([row("A"),row("B")],true);
    assert.equal(await page.locator(".ban-dinh-arrival").count(),2);
    await render([row("A"),row("B")],false);
    await page.waitForFunction(()=>document.querySelectorAll(".ban-dinh-arrival").length===0);
    await render([row("A"),row("B")],true);
    await page.waitForFunction(()=>document.querySelectorAll(".ban-dinh-arrival").length===2);
    await render([],false);
    await page.waitForFunction(()=>document.querySelectorAll(".ban-dinh-arrival").length===0);
    await render([{...row("Portrait"), avatarUrl: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="50" height="50"><rect width="50" height="50" fill="gold"/></svg>'}],true);
    await page.locator(".ban-dinh-arrival-avatar img").waitFor();
    await page.locator(".ban-dinh-arrival-avatar img").dispatchEvent("error");
    await page.waitForFunction(()=>document.querySelector(".ban-dinh-arrival-avatar")?.textContent==="P");
    console.log("PASS replay on reopen, registration text, live arrivals and no polling duplicates");
  } finally {await browser.close();}
}
void main();
