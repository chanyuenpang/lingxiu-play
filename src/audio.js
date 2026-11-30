let ctx,enabled=false;
try{enabled=localStorage.getItem("lingxiu.audio")==="on";}catch{}
export function soundOn(){return enabled;}
export function toggleSound(){
  enabled=!enabled;try{localStorage.setItem("lingxiu.audio",enabled?"on":"off");}catch{}
  if(enabled) playSound("chime");return enabled;
}
const tones={chime:[660,880,1109],pickup:[630,850],strike:[170,85],hurt:[180,110],travel:[330,494],complete:[523,659,784,1047],dash:[270,135],tide:[240,180,125],ember:[392,587]};
export function playSound(name,frequency){
  if(!enabled || !tones[name])return;
  try{
    ctx??=new(window.AudioContext||window.webkitAudioContext)();if(ctx.state==="suspended")ctx.resume().catch(()=>{});
    const notes=name==="chime" && Number.isFinite(frequency) ? [frequency] : tones[name];
    notes.forEach((f,i)=>{
      const oscillator=ctx.createOscillator(),volume=ctx.createGain(),start=ctx.currentTime+i*.08;
      oscillator.type=name==="strike"||name==="hurt"?"triangle":"sine";oscillator.frequency.value=f;
      volume.gain.setValueAtTime(.001,start);volume.gain.exponentialRampToValueAtTime(.075,start+.01);volume.gain.exponentialRampToValueAtTime(.001,start+.22);
      oscillator.connect(volume);volume.connect(ctx.destination);oscillator.start(start);oscillator.stop(start+.23);
    });
  }catch{}
}

