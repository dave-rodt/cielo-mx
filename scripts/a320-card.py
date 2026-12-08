# Hangar picture for the A320neo: a side-view drawing in the app's own made-up "Cielo MX" livery (the sim has no real 3D A320
# model yet). Proportions from the Airbus figures cited in src/flight/aircraft.ts (length 37.57 m); shapes are approximate.
# Writes a320.svg; render it to public/img/aircraft/a320.webp at 1600 x 900 (any browser screenshot, then save as WebP).
import math
W,H=1600,900; S=31.0; CX,CY=800,455; L=37.57; ROT=-4
def P(x,y): return f"{CX+(x-L/2)*S:.1f},{CY-y*S:.1f}"
def poly(pts, **a): return f'<polygon points="{" ".join(P(*p) for p in pts)}" {" ".join(f"{k.replace("_","-")}=\"{v}\"" for k,v in a.items())}/>'
def path(cmds, **a):
    d=[]
    for c in cmds:
        if isinstance(c,str): d.append(c)
        else: d.append(P(*c))
    return f'<path d="{" ".join(d)}" {" ".join(f"{k.replace("_","-")}=\"{v}\"" for k,v in a.items())}/>'
fus=['M',(0,-0.35),'C',(0.05,0.55),(0.7,1.25),(1.6,1.55),'C',(2.6,1.9),(3.6,1.98),(5,1.98),'L',(27.5,1.98),'C',(31,1.95),(34.5,1.6),(37.57,0.95),
     'L',(37.45,0.42),'C',(35,0.05),(31,-0.9),(26.5,-1.92),'L',(5,-1.98),'C',(3.2,-1.95),(1.5,-1.6),(0.6,-1.05),'C',(0.25,-0.8),(0.02,-0.6),(0,-0.35),'Z']
belly=['M',(4.5,-0.75),'L',(29.5,-0.75),'C',(30.5,-1.0),(29,-1.3),(26.5,-1.92),'L',(5,-1.98),'C',(3.2,-1.95),(1.5,-1.6),(0.6,-1.05),'C',(1.5,-0.85),(3,-0.75),(4.5,-0.75),'Z']
swoosh=['M',(0.9,-0.95),'C',(8,-0.55),(20,-0.35),(31,0.25),'C',(34,0.45),(36,0.75),(37.5,0.9),'L',(37.5,0.62),'C',(33,0.1),(26,-0.55),(18,-0.85),'C',(10,-1.05),(4,-1.1),(0.9,-0.95),'Z']
swoosh2=['M',(14,-0.62),'C',(22,-0.4),(29,0.05),(37.5,1.12),'L',(37.5,0.98),'C',(30,0.2),(22,-0.3),(14,-0.62),'Z']
fin=[(28.6,1.95),(34.4,8.0),(36.65,8.0),(37.25,1.4)]
rudder=f'<line x1="{P(35.6,7.95).split(",")[0]}" y1="{P(35.6,7.95).split(",")[1]}" x2="{P(36.2,1.6).split(",")[0]}" y2="{P(36.2,1.6).split(",")[1]}" stroke="#0a2c4d" stroke-width="1.5"/>'
hstab=[(31.8,1.05),(35.9,1.72),(37.35,1.7),(35.3,0.82)]
wing=[(12.2,-1.35),(21.3,-0.08),(23.75,0.02),(19.7,-1.02)]
sharklet=[(21.6,-0.02),(22.75,1.55),(23.3,1.6),(23.8,0.02)]
fairing=['M',(10.5,-1.9),'C',(12.5,-2.45),(19,-2.5),(22.5,-1.9),'Z']
pylon=[(11.4,-1.75),(14.6,-1.75),(16.2,-1.2),(12.2,-1.2)]
eng=['M',(9.3,-1.62),'C',(9.0,-1.75),(9.0,-3.35),(9.3,-3.48),'L',(13.0,-3.42),'C',(13.8,-3.3),(14.4,-3.0),(14.75,-2.75),'L',(14.75,-2.2),'C',(14.3,-1.95),(13.6,-1.72),(13.0,-1.66),'Z']
inlet=['M',(9.3,-1.62),'C',(9.0,-1.75),(9.0,-3.35),(9.3,-3.48),'C',(9.55,-3.3),(9.55,-1.8),(9.3,-1.62),'Z']
plug=['M',(14.75,-2.75),'L',(15.55,-2.5),'L',(14.75,-2.2),'Z']
win=[]
x=6.6
while x<30.4:
    if not (15.9<x<17.0):  # over-wing exits
        win.append(f'<rect x="{CX+(x-L/2)*S:.1f}" y="{CY-0.86*S:.1f}" width="{0.24*S:.1f}" height="{0.36*S:.1f}" rx="{0.11*S:.1f}" fill="#22344a"/>')
    x+=0.535
door=lambda x0,x1: f'<rect x="{CX+(x0-L/2)*S:.1f}" y="{CY-1.5*S:.1f}" width="{(x1-x0)*S:.1f}" height="{2.35*S:.1f}" rx="5" fill="none" stroke="#9aa8b8" stroke-width="1.4"/>'
ck=poly([(1.3,0.98),(2.25,1.52),(3.35,1.78),(3.5,1.22),(2.45,1.02)], fill="#1d2c3f")
svg=f'''<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}">
<defs>
 <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3d6ea6"/><stop offset=".55" stop-color="#6ea7dc"/><stop offset="1" stop-color="#c4e6f3"/></linearGradient>
 <linearGradient id="body" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset=".6" stop-color="#f1f4f8"/><stop offset="1" stop-color="#cfd7e0"/></linearGradient>
 <linearGradient id="gray" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#dfe5ec"/><stop offset="1" stop-color="#aab6c3"/></linearGradient>
 <linearGradient id="fin" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#0f4577"/><stop offset="1" stop-color="#0a2c4d"/></linearGradient>
 <linearGradient id="eng" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#b9c4d0"/></linearGradient>
 <radialGradient id="sun" cx=".82" cy=".1" r=".55"><stop offset="0" stop-color="#fff6d8" stop-opacity=".55"/><stop offset="1" stop-color="#fff6d8" stop-opacity="0"/></radialGradient>
 <clipPath id="fclip">{path(fus)}</clipPath>
</defs>
<rect width="{W}" height="{H}" fill="url(#sky)"/>
<g transform="rotate({ROT} {CX} {CY})">
 {poly(hstab, fill="url(#gray)")}
 {path(fairing, fill="#c3ccd6")}
 {path(fus, fill="url(#body)")}
 <g clip-path="url(#fclip)">{path(belly, fill="#d7dde5")}{path(swoosh, fill="#39b4ff")}{path(swoosh2, fill="#0f4577")}</g>
 {poly(fin, fill="url(#fin)")}{rudder}
 <circle cx="{P(34.9,4.9).split(",")[0]}" cy="{P(34.9,4.9).split(",")[1]}" r="{1.15*S:.1f}" fill="none" stroke="#39b4ff" stroke-width="{0.32*S:.1f}"/>
 <circle cx="{P(34.9,4.9).split(",")[0]}" cy="{P(34.9,4.9).split(",")[1]}" r="{0.45*S:.1f}" fill="#ffd166"/>
 {"".join(win)}{door(3.95,4.75)}{door(32.0,32.75)}{ck}
 <text x="{CX+(7.4-L/2)*S:.1f}" y="{CY-1.18*S:.1f}" font-family="Helvetica Neue, Arial, sans-serif" font-weight="700" font-size="{0.78*S:.1f}" letter-spacing="3" fill="#0f4577">CIELO <tspan fill="#39b4ff">MX</tspan></text>
 {poly(wing, fill="url(#gray)", stroke="#8d9aa9", stroke_width="1")}{poly(sharklet, fill="url(#fin)")}
 {poly(pylon, fill="#cfd7e0")}{path(eng, fill="url(#eng)", stroke="#9aa8b8", stroke_width="1")}{path(inlet, fill="#3a4656")}{path(plug, fill="#56606c")}
 <path d="M {P(12.6,-1.7)} L {P(12.6,-3.42)}" stroke="#c3ccd6" stroke-width="1.2"/>
</g></svg>'''
open('a320.svg','w').write(svg)
