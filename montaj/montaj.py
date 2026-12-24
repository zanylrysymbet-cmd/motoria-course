"""MOTORIA KIDS сабақ монтажы.
python montaj.py <job.json>
job.json мысалы: job-example.json. Уақыттар — БАСТАПҚЫ видео бойынша (секунд).
Не істейді:
  1) үзілістерді (≥0.4 с үнсіздік) кеседі, start/end-ке дейінгі бөлікті алып тастайды;
  2) 3D карточкаларды «фык» дыбысымен қосады (сол жақ жоғарғы бұрыш);
  3) дауысты −16 LUFS-ке теңестіреді;
  4) басына кіріспе, соңына қорытынды қосады.
Сапаға ТИІСПЕЙДІ: түпнұсқа өлшемі мен fps сақталады, түс өзгертілмейді, жақындату жоқ, CRF 14."""
import json,subprocess,sys,os,wave,numpy as np
HERE=os.path.dirname(os.path.abspath(__file__))
J=json.load(open(sys.argv[1])); V=J['video']; WORK=J.get('work','work'); OUT=J['out']
os.makedirs(WORK,exist_ok=True)
pr=json.loads(subprocess.check_output(['ffprobe','-v','error','-select_streams','v','-show_entries','stream=width,height,r_frame_rate','-show_entries','format=duration','-of','json',V]))
Wd,Ht=pr['streams'][0]['width'],pr['streams'][0]['height']; n_,d_=map(int,pr['streams'][0]['r_frame_rate'].split('/')); FPS=round(n_/d_,3); DUR=float(pr['format']['duration'])
START=J.get('start',0); END=J.get('end',DUR); THR=J.get('silence_db',-38); GAP=J.get('min_pause',0.4)
wav=os.path.join(WORK,'a.wav')
subprocess.run(['ffmpeg','-loglevel','error','-y','-i',V,'-ac','1','-ar','16000',wav],check=True)
f=wave.open(wav);a=np.frombuffer(f.readframes(f.getnframes()),'<i2').astype(float)/32768
db=20*np.log10(np.array([np.sqrt(np.mean(a[i*160:(i+1)*160]**2)) for i in range(len(a)//160)])+1e-9)
v=db>THR;reg=[];i=0;n=len(v)
while i<n:
    if v[i]:
        j=i
        while j<n and v[j]: j+=1
        reg.append([i/100,j/100]);i=j
    else:i+=1
reg=[r for r in reg if r[1]>START and r[0]<END]
m=[reg[0][:]]
for s,e in reg[1:]:
    if s-m[-1][1]<GAP: m[-1][1]=e
    else: m.append([s,e])
m=[[max(START,s-0.12),min(e+0.18,END)] for s,e in m if e-s>0.08]
for c in J.get('cut',[]):  # қолмен кесілетін жерлер [[from,to],...]
    nm=[]
    for s,e in m:
        if e<=c[0] or s>=c[1]: nm.append([s,e])
        else:
            if s<c[0]: nm.append([s,c[0]])
            if e>c[1]: nm.append([c[1],e])
    m=nm
k=[m[0]]
for s,e in m[1:]:
    if s<=k[-1][1]: k[-1][1]=e
    else: k.append([s,e])
def mp(x):
    t=0
    for s,e in k:
        if x<s: return t
        if x<=e: return t+x-s
        t+=e-s
    return t
cards=[];ov=[]
for c in J.get('cards',[]):
    S,E=round(mp(c['from']),2),round(mp(c['to']),2); c=dict(c); c['d']=round(E-S,2); cards.append(c); ov.append((S,E))
print(len(k),'бөлік, нәтиже',round(sum(e-s for s,e in k),1),'с (бастапқы',round(DUR,1),'с)')
if cards:
    json.dump(cards,open(os.path.join(WORK,'cards.json'),'w'),ensure_ascii=False)
    subprocess.run(['node',os.path.join(HERE,'anim','render.js'),os.path.join(WORK,'cards.json'),os.path.join(WORK,'anim')],check=True)
subprocess.run([sys.executable,os.path.join(HERE,'fyk.py'),os.path.join(WORK,'fyk.wav')],check=True)
N=len(k)
fc=[f"[0:v]split={N}"+''.join(f'[vs{i}]' for i in range(N))+f";[0:a]asplit={N}"+''.join(f'[as{i}]' for i in range(N))]
for i,(s,e) in enumerate(k):
    d=e-s
    fc.append(f"[vs{i}]trim={s:.3f}:{e:.3f},setpts=PTS-STARTPTS[v{i}];[as{i}]atrim={s:.3f}:{e:.3f},asetpts=PTS-STARTPTS,afade=t=in:d=0.02,afade=t=out:st={d-0.03:.3f}:d=0.03[a{i}]")
fc.append(''.join(f'[v{i}][a{i}]' for i in range(N))+f"concat=n={N}:v=1:a=1[bv0][ba0]")
inp=['-i',V];cur='[bv0]'
for j,(s,e) in enumerate(ov):
    inp+=['-framerate','25','-i',os.path.join(WORK,'anim',f'f{j}','%04d.png')]
    fc.append(f"[{j+1}:v]scale={Wd}:{Ht}:flags=lanczos,format=rgba,setpts=PTS+{s}/TB[k{j}]")
    fc.append(f"{cur}[k{j}]overlay=0:0:eof_action=pass[o{j}]");cur=f'[o{j}]'
X=len(ov)+1
inp+=['-i',os.path.join(WORK,'fyk.wav'),'-i',os.path.join(HERE,'assets','motoria-intro.mp4'),'-i',os.path.join(HERE,'assets','motoria-outro.mp4')]
fc.append(f"[ba0]loudnorm=I=-16:TP=-1.5:LRA=9,aresample=48000,aformat=channel_layouts=stereo[vo]")
if ov:
    fc.append(f"[{X}:a]asplit={len(ov)}"+''.join(f'[f{j}]' for j in range(len(ov))))
    for j,(s,e) in enumerate(ov): fc.append(f"[f{j}]adelay={max(0,int((s-0.22)*1000))}:all=1,volume={J.get('fyk_volume',0.32)}[fd{j}]")
    fc.append("[vo]"+''.join(f'[fd{j}]' for j in range(len(ov)))+f"amix=inputs={len(ov)+1}:normalize=0:duration=first,alimiter=limit=0.89[ba]")
else: fc.append("[vo]anull[ba]")
for x,lab in ((X+1,'i'),(X+2,'e')):
    fc.append(f"[{x}:v]scale={Wd}:{Ht}:flags=lanczos,fps={FPS},format=yuv420p,setsar=1[{lab}v];[{x}:a]aresample=48000,aformat=channel_layouts=stereo[{lab}a]")
parts='[iv][ia][bv][ba][ev][ea]' if J.get('intro_outro',True) else '[bv][ba]'
fc.append(f"{cur}fps={FPS},format=yuv420p,setsar=1[bv];{parts}concat=n={len(parts)//8}:v=1:a=1[V][A]")
subprocess.run(['ffmpeg','-loglevel','error','-y']+inp+['-filter_complex',';'.join(fc),'-map','[V]','-map','[A]','-c:v','libx264','-crf',str(J.get('crf',14)),'-preset','slow','-pix_fmt','yuv420p','-color_primaries','bt709','-color_trc','bt709','-colorspace','bt709','-c:a','aac','-b:a','192k','-movflags','+faststart',OUT],check=True)
print('дайын:',OUT)
