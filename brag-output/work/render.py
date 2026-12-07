import asyncio, subprocess
from pathlib import Path
import imageio_ffmpeg
from playwright.async_api import async_playwright
HERE=Path(__file__).parent
FPS=30; DUR=22.5; N=int(FPS*DUR); POSTER=10.4
async def main():
    ff=imageio_ffmpeg.get_ffmpeg_exe()
    proc=subprocess.Popen([ff,'-y','-loglevel','error','-f','image2pipe','-framerate',str(FPS),'-c:v','png','-i','-',
        '-c:v','libx264','-pix_fmt','yuv420p','-crf','17','-preset','slow','-r',str(FPS),str(HERE/'video_noaudio.mp4')],stdin=subprocess.PIPE)
    async with async_playwright() as p:
        b=await p.chromium.launch(channel="chrome")
        pg=await b.new_page(viewport={"width":1920,"height":1080})
        pg.on("pageerror", lambda e: print("pageerror:", e))
        await pg.goto((HERE/"video.html").as_uri()); await pg.evaluate("window.__ready")
        for i in range(N):
            t = POSTER if i==0 else i/FPS
            await pg.evaluate(f"render({t})")
            png=await pg.screenshot(type='png')
            if i==0: (HERE.parent/'brag.jpg').write_bytes(await pg.screenshot(type='jpeg',quality=92))
            proc.stdin.write(png)
            if i%90==0: print('frame',i,flush=True)
        await b.close()
    proc.stdin.close(); proc.wait(); print('done',proc.returncode)
asyncio.run(main())
