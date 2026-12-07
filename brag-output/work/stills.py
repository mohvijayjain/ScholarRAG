import sys, asyncio
from pathlib import Path
from playwright.async_api import async_playwright
HERE=Path(__file__).parent
async def main(times, outdir):
    out=HERE/outdir; out.mkdir(exist_ok=True)
    async with async_playwright() as p:
        b=await p.chromium.launch(channel="chrome")
        pg=await b.new_page(viewport={"width":1920,"height":1080})
        pg.on("console", lambda m: print("console:", m.text))
        pg.on("pageerror", lambda e: print("pageerror:", e))
        await pg.goto((HERE/"video.html").as_uri())
        await pg.evaluate("window.__ready")
        for t in times:
            await pg.evaluate(f"render({t})")
            await pg.screenshot(path=str(out/f"t{t:06.2f}.png"))
        await b.close()
asyncio.run(main([float(x) for x in sys.argv[2:]], sys.argv[1]))
