import subprocess, imageio_ffmpeg, re
ff=imageio_ffmpeg.get_ffmpeg_exe()
subprocess.run([ff,'-y','-loglevel','error','-i','video_noaudio.mp4','-i','soundtrack.wav','-c:v','copy','-c:a','aac','-b:a','192k','-shortest','-movflags','+faststart','../brag.mp4'],check=True)
r=subprocess.run([ff,'-i','../brag.mp4','-map','0:v','-f','null','-'],capture_output=True,text=True).stderr
print(re.findall(r'frame=\s*(\d+)',r)[-1:], re.findall(r'Duration: [\d:.]+',r), re.findall(r'Stream.*',r)[:2])
for t in (0, 3.5, 10.0, 12.6, 17.5, 21.0):
    subprocess.run([ff,'-y','-loglevel','error','-ss',str(t),'-i','../brag.mp4','-frames:v','1','-vf','scale=640:-1',f'chk_{t}.png'],check=True)
