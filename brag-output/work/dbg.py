import asyncio
from pathlib import Path
from playwright.async_api import async_playwright
HERE=Path(__file__).parent
async def main():
    async with async_playwright() as p:
        b=await p.chromium.launch(channel="chrome")
        pg=await b.new_page(viewport={"width":1920,"height":1080})
        pg.on("pageerror", lambda e: print("pageerror:", e))
        await pg.goto((HERE/"video.html").as_uri()); await pg.evaluate("window.__ready")
        await pg.evaluate("render(17.0)")
        print(await pg.evaluate("(()=>{const c=document.getElementById('call2');const r=c.getBoundingClientRect();return [getComputedStyle(c).display,c.style.opacity,r.left,r.top,r.width, JSON.stringify(document.getElementById('answer').getBoundingClientRect())]})()"))
        await b.close()
asyncio.run(main())
