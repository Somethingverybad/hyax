import type { Edit } from "@/lib/actionScenes";

const tau = Math.PI * 2;
const clamp = (t: number) => Math.min(1, Math.max(0, t));
const seed = (n: number) => Math.abs(Math.sin(n * 146.564) * 231.97) % 1;

// 800×800 stage. Origin is the centre of the recipient's portrait.
export function drawEdit(c: CanvasRenderingContext2D, scene: Edit, color: string, t: number, d: number) {
  const line = (pts: number[], width = 3, stroke = color) => {
    c.beginPath();
    c.moveTo(pts[0], pts[1]);
    for (let i = 2; i < pts.length; i += 2) c.lineTo(pts[i], pts[i+1]);
    c.lineWidth = width; c.strokeStyle = stroke; c.stroke();
  };
  const halo = (x: number, y: number, r: number, tint: string) => {
    const g = c.createRadialGradient(x,y,0,x,y,r);
    g.addColorStop(0,tint); g.addColorStop(1,tint.slice(0,7)+"00");
    c.fillStyle = g; c.fillRect(x-r,y-r,2*r,2*r);
  };
  const ring = (rx: number, ry: number, tilt: number, width = 2) => {
    c.beginPath(); c.ellipse(0,0,rx,ry,tilt,0,tau);
    c.strokeStyle = color; c.lineWidth = width; c.stroke();
  };
  c.lineJoin = c.lineCap = "round";
  const power = clamp(d * 5);
  if (d > 0 && d < .68) {
    c.globalAlpha = 1-d/.68;
    ring(95+d*620,95+d*620,0,6);
    c.globalAlpha = 1;
  }
  if (scene === "gigachad" || scene === "overdrive") {
    const electric = scene === "overdrive";
    c.globalAlpha = power;
    for (let k=0; k<9; k++) {
      c.rotate(tau/9);
      const path = [electric ? 119 : 215,0];
      for (let j=0; j<10; j++) {
        const r = seed(100*k+j+Math.floor(t*9)*113);
        path.push(path[0]+(j+1)*33, (r-.5)*88);
      }
      line(path,10,color+"40"); line(path,2.5,"#ffffff");
      if (electric) line([path[4],path[5],240,70,270,63,360,154],2);
    }
  } else if (scene === "sigma") {
    const y = -132-105*(1-power);
    c.globalAlpha = clamp(t*2);
    const crown = [-90,y,-102,y-75,-45,y-37,0,y-103,45,y-37,102,y-75,90,y,-90,y];
    line(crown,9,"#ffbc50"); line([-84,y+12,84,y+12],4,"#ffdb88");
    c.globalAlpha = power;
    for (const x of [-47,47]) {
      halo(x,-18,58,"#ff0714"); line([x-21,-20,x+21,-20],6,"#fff2ef");
    }
    line([-245,-20,245,-20],2,"#ff2839");
  } else if (scene === "mewing") {
    // The tip pauses at the lips, then traces the left jaw from chin to ear.
    const ease = (v: number) => { const x = clamp(v); return x*x*(3-2*x); };
    const enter = ease((t-.15)/.44);
    const lower = ease((t-.98)/.30);
    const sweep = ease((t-1.28)/.86);
    const exit = ease((t-2.53)/.44);
    const angle = sweep * Math.PI * .49;
    const x = -126 * Math.sin(angle);
    const y = 198 - 185*enter + 113*lower + 126*(Math.cos(angle)-1);
    if (sweep > 0) {
      c.save();
      c.globalAlpha = 1 - ease((t-3.12)/.55);
      c.shadowColor = color; c.shadowBlur = 18;
      c.beginPath(); c.arc(0, 0, 126, Math.PI/2, Math.PI/2 + angle);
      c.strokeStyle = color; c.lineWidth = 14; c.stroke();
      c.strokeStyle = "#fff"; c.lineWidth = 5; c.stroke();
      halo(x,y,34,"#fff0fa");
      c.restore();
    }
    c.save();
    c.globalAlpha = enter*(1-exit);
    c.translate(x-65*exit,y+80*exit);
    c.rotate((.09 + .83*sweep) * (1-exit));
    c.font = '134px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif';
    c.textAlign = "center"; c.textBaseline = "middle";
    c.shadowColor = "#180e2b99"; c.shadowBlur = 10; c.shadowOffsetY = 6;
    c.fillStyle = "#ffcd48";
    c.fillText("☝️", -17, 64);
    c.restore();
  } else if (scene === "farm" || scene === "ascend") {
    c.translate(0,scene === "ascend" ? -185*clamp(d*.65) : -16*Math.sin(t*4));
    for (let n=0;n<4;n++) {
      const a=t*1.3+n*.84;
      c.globalAlpha=.36+n*.15;
      ring(168+n*22,45+n*11,a,3);
      halo(Math.cos(a)*(168+n*22),Math.sin(a)*(168+n*22),26,color);
    }
    if (scene === "ascend") {
      c.globalAlpha=clamp(d-0.6);
      halo(0,0,155,"#ffffff");
      for(let i=0;i<8;i++){c.rotate(tau/8);line([0,0,i%2?72:144,0],4,"#ffffff");}
    }
  } else if (scene === "cold" || scene === "minus") {
    const ice = scene === "cold";
    if (ice && d < .32) {
      c.globalAlpha = clamp(t*1.5);
      for(let k=0;k<8;k++){
        c.rotate(tau/8);line([0,0,76,9,107,-7,178,4],3,"#e5faff");
        line([76,9,86,42,113,65],2);
      }
    }
    for(let k=1;k<=(ice?50:138);k++){
      const v = Math.max(0,d-(ice ? .25 : seed(k)*.55));
      if(!v) continue;
      c.save();
      const a=k*2.4, r=seed(k)*126+v*(ice?160:35);
      c.translate(Math.cos(a)*r,Math.sin(a)*r+(ice?128*v*v:-v*140));
      c.rotate(a+v*4); c.globalAlpha=clamp(1.7-v);
      c.fillStyle=k%3?color:"#fff";
      const w=(ice?40:8)*(.4+seed(k+2));
      c.beginPath();c.moveTo(0,w);c.lineTo(-w/2,-w*.75);c.lineTo(w*.6,0);c.fill();
      c.restore();
    }
  } else if (scene === "nuke" && d>0) {
    const h=clamp(d*1.3);
    halo(0,68,300*power,"#ff8122");
    for(let k=0;k<35;k++) {
      const a=k*2.4;
      halo(Math.cos(a)*31,100-k*7*h,60*power,k%2?"#ffac21":"#ff7733");
      halo(Math.cos(a)*150*h,-175*h+Math.sin(a)*54*h,99*power,k%3?"#ff8422":"#ffeaa1");
    }
    halo(0,0,390*power,"#fff4aa"+Math.round(210*(1-h)).toString(16).padStart(2,"0"));
  } else if (scene === "check") {
    for (const x of [-143,143]) {
      for (const a of [-1,1]) for(const b of [-1,1])
        line([x+75*a,123*b,x+119*a,123*b,x+119*a,79*b],5);
      const y=110*Math.sin(6*t);
      if(d<.45) line([x-112,y,x+112,y],5);
      else line([x-26,70,x,96,x+50,38],10);
    }
  } else if (scene === "cooked") {
    for(let k=0;k<45;k++){
      const p=(t*1.45+seed(k))%1;
      c.globalAlpha=(1-p)*power;
      halo((seed(k+4)-.5)*275+Math.sin(t*10+k)*20,144-p*252,78-p*35,k%2?"#ff4400":"#ffac11");
    }
  } else if (scene === "cinema") {
    for(const sign of [-1,1]){
      const x=sign*(134+Math.sin(t*3)*66);
      c.fillStyle="#ffe2a325"; c.beginPath(); c.moveTo(sign*312,-320);
      c.lineTo(x-250,175); c.lineTo(x+60,175); c.fill();
      halo(sign*312,-300,94,"#ffde91");
    }
  }
  for(let i=1;i<68;i++){
    const a=i*2.4, p=(seed(i)+t*.23)%1;
    const r=142+260*p;
    const x=Math.cos(a)*r, y=Math.sin(a)*r;
    c.globalAlpha=(1-p)*(.45+.55*power);
    c.fillStyle=i%4?color:"#fff";
    if(scene==="cinema") c.fillRect(x,700*p-310,5,13);
    else c.fillRect(x,y,3,scene==="ascend"?16:3);
  }
}
