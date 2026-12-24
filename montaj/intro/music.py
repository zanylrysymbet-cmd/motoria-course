import numpy as np, wave, sys
SR=48000
def note(f): return 440*2**((f-69)/12)
def pad(dur, chord, att=0.9, rel=1.0):
    t=np.arange(int(SR*dur))/SR; s=np.zeros_like(t)
    for m in chord:
        for det in (-0.12,0,0.12):
            fr=note(m+det/1)
            s+=np.sin(2*np.pi*fr*t)*0.5+0.18*np.sin(2*np.pi*fr*2*t)
    env=np.minimum(1,t/att)*np.minimum(1,(dur-t)/rel).clip(0,1)
    lfo=1+0.06*np.sin(2*np.pi*0.7*t)
    return s*env*lfo/len(chord)/3
def bell(total, at, m, amp=0.5):
    t=np.arange(int(SR*total))/SR; x=t-at; s=np.zeros_like(t); on=x>=0
    fr=note(m); xx=x[on]
    s[on]=(np.sin(2*np.pi*fr*xx)+0.35*np.sin(2*np.pi*fr*2.76*xx)*np.exp(-xx*6)+0.2*np.sin(2*np.pi*fr*4.07*xx)*np.exp(-xx*9))*np.exp(-xx*2.6)*np.minimum(1,xx/0.004)
    return s*amp
def make(total, chord, bells, out):
    s=pad(total, chord, att=1.0, rel=0.9)
    for at,m,a in bells: s+=bell(total,at,m,a)*0.35
    # жұмсақ реверб (бірнеше кешіктіру)
    r=np.zeros_like(s)
    for d,g in ((0.043,.35),(0.071,.28),(0.113,.22),(0.167,.16),(0.233,.11)):
        k=int(SR*d); r[k:]+=s[:-k]*g
    s=s+r*0.6
    s=s/np.max(np.abs(s))*0.8
    st=np.stack([s, np.roll(s,int(SR*0.011))],1)
    w=wave.open(out,'wb'); w.setnchannels(2); w.setsampwidth(2); w.setframerate(SR); w.writeframes((st*32767).astype('<i2').tobytes()); w.close()
# Кіріспе: Fmaj9 — логотип ашылғанда, сөздер шыққанда қоңырау
make(5.0, [53,60,64,69], [(0.12,77,1),(1.5,81,.7),(1.72,84,.6),(2.1,88,.55),(2.6,84,.4)], 'intro.wav')
# Қорытынды: Cmaj7 → тыныш аяқталу
make(3.0, [48,55,59,64], [(0.15,76,1),(0.6,79,.6),(0.8,83,.55),(1.0,88,.5)], 'outro.wav')
