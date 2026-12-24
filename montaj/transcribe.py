"""Қазақша транскрипция (сөз уақыттарымен). VAD өшірулі — сөз жоғалмасын.
python transcribe.py <видео> <жұмыс папка> [--model medium]
Шығысы: <жұмыс папка>/words.json және экранға үзіліспен бөлінген мәтін."""
import sys,json,subprocess,wave,numpy as np,argparse,os
ap=argparse.ArgumentParser();ap.add_argument('video');ap.add_argument('work');ap.add_argument('--model',default='medium');a=ap.parse_args()
os.makedirs(a.work,exist_ok=True);wav=os.path.join(a.work,'a.wav')
subprocess.run(['ffmpeg','-loglevel','error','-y','-i',a.video,'-ac','1','-ar','16000',wav],check=True)
from faster_whisper import WhisperModel
f=wave.open(wav);pcm=np.frombuffer(f.readframes(f.getnframes()),'<i2').astype(np.float32)/32768
m=WhisperModel(a.model,compute_type='int8')
segs,_=m.transcribe(pcm,language='kk',word_timestamps=True,vad_filter=False,condition_on_previous_text=False)
w=[{'text':x.word.strip(),'start':round(x.start,2),'end':round(x.end,2)} for s in segs for x in s.words]
json.dump(w,open(os.path.join(a.work,'words.json'),'w'),ensure_ascii=False)
line=[];st=None;pv=None
for x in w:
    if pv is not None and x['start']-pv>0.5: print(f'[{st:6.1f}-{pv:6.1f}]',' '.join(line));line=[];st=None
    if st is None: st=x['start']
    line.append(f"{x['text']}@{x['start']:.1f}");pv=x['end']
if line: print(f'[{st:6.1f}-{pv:6.1f}]',' '.join(line))
