"""«Фык» дыбысы: жұмсақ whoosh + поп. python fyk.py out.wav"""
import numpy as np,wave,sys
SR=48000;t=np.arange(int(SR*0.5))/SR;n=np.random.default_rng(1).standard_normal(len(t))
fc=300+4000*np.sin(np.pi*np.clip(t/0.32,0,1))**2;y=np.zeros_like(n);s=0
for i in range(len(n)):
    al=1-np.exp(-2*np.pi*fc[i]/SR);s+=al*(n[i]-s);y[i]=s
y*=np.sin(np.pi*np.clip(t/0.32,0,1))**1.5*0.5
tp=t-0.26;pop=np.where(tp>0,np.sin(2*np.pi*(700*tp-900*tp**2))*np.exp(-tp*28),0)*0.6
x=y+pop;x=x/np.abs(x).max()*0.9;st=np.stack([x,x],1)
w=wave.open(sys.argv[1],'wb');w.setnchannels(2);w.setsampwidth(2);w.setframerate(SR);w.writeframes((st*32767).astype('<i2').tobytes())
