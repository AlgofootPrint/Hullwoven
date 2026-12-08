// Original Hullwoven geometry: a ship in side profile (hull + bridge) over a woven signal-orange seam.
export function Mark({size=34}:{size?:number}){
 return <svg className="mark" width={size} height={size} viewBox="0 0 40 40" aria-hidden="true" focusable="false">
  <rect width="40" height="40" rx="9" fill="#0f2a3d"/>
  <path d="M5.5 22.5h29l-3.6 6.6a2.6 2.6 0 0 1-2.3 1.4H11.4a2.6 2.6 0 0 1-2.3-1.4Z" fill="#f3f0e8"/>
  <path d="M20.5 22.5v-8.2h7.2v8.2" fill="none" stroke="#f3f0e8" strokeWidth="2.2" strokeLinejoin="round"/>
  <path d="M23.4 14.3V9.6" stroke="#f3f0e8" strokeWidth="2.2" strokeLinecap="round"/>
  <path d="M9.6 26.4h4.6m3.2 0h4.6m3.2 0h4.6" stroke="#ff7a3d" strokeWidth="2.2" strokeLinecap="round"/>
 </svg>;
}

// Decorative dry-dock elevation drawn as survey linework for the hero background.
export function HullDrawing(){
 return <svg className="hull-drawing" viewBox="0 0 900 420" preserveAspectRatio="xMaxYMax slice" aria-hidden="true" focusable="false">
  <defs>
   <pattern id="hw-grid" width="30" height="30" patternUnits="userSpaceOnUse"><path d="M30 0H0V30" fill="none" stroke="currentColor" strokeOpacity=".09" strokeWidth="1"/></pattern>
  </defs>
  <rect width="900" height="420" fill="url(#hw-grid)"/>
  <g fill="none" stroke="currentColor" strokeOpacity=".34" strokeWidth="1.3">
   <path d="M210 270h560l58-46h38l-30 66-62 26H268l-52-26z"/>
   <path d="M238 292h560M262 304h510" strokeOpacity=".2"/>
   <path d="M420 270v-74h168v74M450 196v-34h54v34M520 196v-22h40v22"/>
   <path d="M610 270v-40h70l28 40"/>
   <path d="M300 270v-26h70v26"/>
  </g>
  <g fill="none" stroke="currentColor" strokeOpacity=".22" strokeWidth="1">
   <path d="M150 352h760" strokeDasharray="6 8"/>
   <path d="M300 316v36M420 316v36M540 316v36M660 316v36M780 316v36"/>
   <rect x="286" y="316" width="28" height="14"/><rect x="406" y="316" width="28" height="14"/><rect x="526" y="316" width="28" height="14"/><rect x="646" y="316" width="28" height="14"/><rect x="766" y="316" width="28" height="14"/>
   <path d="M210 382h616M210 376v12M826 376v12"/>
  </g>
  <g fill="currentColor" fillOpacity=".42" fontFamily="'IBM Plex Mono',monospace" fontSize="10" letterSpacing="1.5">
   <text x="214" y="404">LOA · NOT TO SCALE</text><text x="702" y="404">DRY DOCK 3</text>
   <text x="616" y="222">PUMP RM</text>
  </g>
  <g stroke="#ff7a3d" strokeWidth="1.6" fill="none">
   <rect x="628" y="246" width="34" height="18" rx="2"/>
   <path d="M662 255h64l22-34h46" strokeDasharray="4 5"/>
  </g>
  <circle cx="794" cy="221" r="4" fill="#ff7a3d"/>
 </svg>;
}
